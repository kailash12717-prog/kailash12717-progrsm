import { schema } from './config.js';
import { getDocument, runQuery, stringFilter } from './firestore.js';

const norm = (value) => String(value ?? '').trim().toLowerCase();

/** Returns the first non-empty value among candidate field names. */
export function pick(object, candidates) {
  if (!object) return undefined;
  for (const key of candidates || []) {
    const value = object[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

let detectedUserField = null;

export function configuredUserField() {
  return process.env.DZ7_USER_FIELD || detectedUserField || schema.userFieldCandidates[0];
}

export function toIso(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object' && value.seconds !== undefined) return new Date(Number(value.seconds) * 1000).toISOString();
  return null;
}

const SIZE_UNITS = { b: 1, kb: 1e3, kib: 1024, mb: 1e6, mib: 1024 ** 2, gb: 1e9, gib: 1024 ** 3, tb: 1e12, tib: 1024 ** 4 };

/** Accepts numbers, "2.4 GB" style strings, or {bytes: n} maps. */
export function parseSizeBytes(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value) : null;
  if (typeof value === 'object') {
    const nested = value.bytes ?? value.size ?? value.value ?? value.bytesValue;
    return nested === undefined ? null : parseSizeBytes(nested);
  }
  const text = String(value).trim();
  if (!text) return null;
  const match = /^([\d.]+)\s*(b|kb|kib|mb|mib|gb|gib|tb|tib)?$/i.exec(text);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * (SIZE_UNITS[(match[2] || 'b').toLowerCase()] || 1));
}

export function normalizeSha256(value) {
  if (!value) return null;
  const text = String(value).trim().replace(/^sha-?256:/i, '').trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(text) ? text : null;
}

export function productIdOf(order) {
  const raw = pick(order, schema.orderFields.productId);
  if (raw === undefined) return '';
  return String(raw).split('/').filter(Boolean).pop() || '';
}

/**
 * Fail-closed availability decision.
 *
 * A purchase is only downloadable when the administrator approval status is a
 * known approved value AND the payment status is confirmed (or absent, which is
 * how the store records fully approved orders). Anything unknown or pending is
 * treated as unavailable - the client can never upgrade its own access.
 */
export function evaluateAvailability(order) {
  const accessRaw = pick(order, schema.orderFields.accessStatus) ?? pick(order, schema.orderFields.status);
  const paymentRaw = pick(order, schema.orderFields.paymentStatus);
  const access = norm(accessRaw);
  const payment = norm(paymentRaw);
  const approved = schema.approvedValues.map(norm);
  const pending = schema.pendingValues.map(norm);
  const rejected = schema.rejectedValues.map(norm);

  if (access && rejected.includes(access)) return { available: false, reason: 'rejected', access, payment };
  if (payment && rejected.includes(payment)) return { available: false, reason: 'payment-rejected', access, payment };
  if (!access) return { available: false, reason: 'no-status', access, payment };
  if (pending.includes(access)) return { available: false, reason: 'pending-approval', access, payment };
  if (!approved.includes(access)) return { available: false, reason: 'unrecognised-status', access, payment };
  if (!payment) return { available: true, access, payment };
  if (approved.includes(payment)) return { available: true, access, payment };
  if (pending.includes(payment)) return { available: false, reason: 'payment-pending', access, payment };
  return { available: false, reason: 'unrecognised-payment-status', access, payment };
}

/** Normalised purchase object. The private package URL is never included. */
export function buildPurchase(order, product) {
  const access = evaluateAvailability(order);
  const orderId = String(pick(order, schema.orderFields.orderId) || order.id || '');
  const rawSize = pick(order, schema.orderFields.fileSizeBytes) ?? pick(product, schema.productFields.fileSizeBytes);
  const sizeBytes = parseSizeBytes(rawSize);
  const name = pick(order, schema.orderFields.productName) ?? pick(product, schema.productFields.name);
  const category = pick(product, schema.productFields.category) ?? pick(order, ['category', 'productCategory']);
  const version = pick(order, schema.orderFields.version) ?? pick(product, schema.productFields.version);

  return {
    orderId,
    orderDocId: order.id || '',
    productId: productIdOf(order),
    productName: name ? String(name) : 'Untitled Trainz content',
    category: category ? String(category) : 'Trainz content',
    version: version ? String(version) : '',
    imageUrl: String(pick(product, schema.productFields.image) ?? ''),
    description: String(pick(product, schema.productFields.description) ?? ''),
    fileSizeBytes: sizeBytes,
    fileSizeText: typeof rawSize === 'string' ? rawSize : '',
    expectedSha256: normalizeSha256(pick(order, schema.orderFields.sha256) ?? pick(product, schema.productFields.sha256)),
    purchasedAt: toIso(pick(order, schema.orderFields.purchasedAt)),
    approvedAt: toIso(pick(order, schema.orderFields.approvedAt)),
    statusLabel: String(pick(order, schema.orderFields.accessStatus) ?? pick(order, schema.orderFields.status) ?? ''),
    paymentLabel: String(pick(order, schema.orderFields.paymentStatus) ?? ''),
    downloadable: access.available,
    unavailableReason: access.available ? null : access.reason
  };
}

async function queryUserOrders(uid, idToken) {
  const candidates = process.env.DZ7_USER_FIELD ? [process.env.DZ7_USER_FIELD] : schema.userFieldCandidates;
  const order = detectedUserField ? [detectedUserField, ...candidates.filter((field) => field !== detectedUserField)] : candidates;
  const failures = [];

  for (const field of order) {
    try {
      const docs = await runQuery(schema.ordersCollection, [stringFilter(field, uid)], idToken, { limit: 300 });
      detectedUserField = field;
      return { docs, field };
    } catch (error) {
      failures.push(`${field}: ${error.message}`);
      // Permission problems are real configuration issues, not a wrong field name.
      if (error.status === 403 || error.status === 401) throw error;
      if (error.status !== 400) throw error;
    }
  }
  throw new Error(
    `Could not read the "${schema.ordersCollection}" collection using any configured owner field (${candidates.join(', ')}). ` +
      `Set DZ7_USER_FIELD or provide DZ7_SCHEMA_JSON. Details: ${failures.join(' | ')}`
  );
}

async function loadProducts(orders, idToken) {
  const ids = [...new Set(orders.map(productIdOf).filter(Boolean))];
  const map = new Map();
  await Promise.all(
    ids.map(async (id) => {
      try {
        const doc = await getDocument(schema.productsCollection, id, idToken);
        if (doc) map.set(id, doc);
      } catch {
        /* a missing/unreadable product must not break the whole list */
      }
    })
  );
  return map;
}

/** Lists the signed-in customer's orders, normalised and access-evaluated. */
export async function listPurchases(uid, idToken) {
  const { docs, field } = await queryUserOrders(uid, idToken);
  const products = await loadProducts(docs, idToken);
  const purchases = docs.map((order) => buildPurchase(order, products.get(productIdOf(order)) || null));
  purchases.sort((a, b) => String(b.approvedAt || b.purchasedAt || '').localeCompare(String(a.approvedAt || a.purchasedAt || '')));
  return { purchases, userField: field };
}

/**
 * Loads one order and proves ownership. Returns null when the order does not
 * exist OR belongs to somebody else, so the API never reveals foreign orders.
 */
export async function getOwnedOrder(uid, orderId, idToken) {
  const order = await getDocument(schema.ordersCollection, String(orderId), idToken);
  if (!order) return null;
  const owner = pick(order, [configuredUserField(), ...schema.userFieldCandidates]);
  if (owner === undefined || String(owner) !== String(uid)) return null;
  return order;
}

/** Resolves the private package location for an order (server-side only). */
export async function resolveFileForOrder(order, idToken) {
  const productId = productIdOf(order);
  let product = null;
  if (productId) {
    try {
      product = await getDocument(schema.productsCollection, productId, idToken);
    } catch {
      product = null;
    }
  }
  const url = pick(order, schema.orderFields.downloadLink) ?? pick(product, schema.productFields.downloadLink);
  const rawSize = pick(order, schema.orderFields.fileSizeBytes) ?? pick(product, schema.productFields.fileSizeBytes);
  const version = pick(order, schema.orderFields.version) ?? pick(product, schema.productFields.version);
  return {
    url: url ? String(url) : '',
    fileName: String(pick(order, schema.orderFields.fileName) ?? pick(product, schema.productFields.fileName) ?? ''),
    sizeBytes: parseSizeBytes(rawSize),
    sha256: normalizeSha256(pick(order, schema.orderFields.sha256) ?? pick(product, schema.productFields.sha256)),
    version: version ? String(version) : '',
    productName: String(pick(order, schema.orderFields.productName) ?? pick(product, schema.productFields.name) ?? 'Trainz package')
  };
}

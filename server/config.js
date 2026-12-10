import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const env = process.env;

/**
 * Public Firebase *web* configuration.
 *
 * These values are NOT secrets - they are already embedded in the public
 * TZSim Store pages (https://tzsim-store.web.app/). They identify the project;
 * they do not grant access to any data. Firestore security rules and Firebase
 * Authentication still decide what each signed-in customer may read.
 *
 * Admin credentials (service account private keys) are NEVER read by the
 * browser and are not required by this server.
 */
export const firebaseWebConfig = {
  apiKey: env.FIREBASE_API_KEY || 'AIzaSyAnYTQidqQc7fQphPhXLvm_yDM91Ifqino',
  authDomain: env.FIREBASE_AUTH_DOMAIN || 'tzsim-store.firebaseapp.com',
  projectId: env.FIREBASE_PROJECT_ID || 'tzsim-store',
  storageBucket: env.FIREBASE_STORAGE_BUCKET || 'tzsim-store.firebasestorage.app',
  messagingSenderId: env.FIREBASE_MESSAGING_SENDER_ID || '471678542890',
  appId: env.FIREBASE_APP_ID || '1:471678542890:web:4e5289cf33b58452564f53'
};

export const projectId = firebaseWebConfig.projectId;
export const appName = 'DANGER_ZONE_7 CLIENT';

/** Clearly labelled sample data for local UI/QA runs. Off unless explicitly enabled. */
export const demoMode = /^(1|true|yes|on)$/i.test(env.DZ7_DEMO_MODE || '');

/** How long a signed download authorization stays valid (seconds). */
export const downloadTokenTtl = Number(env.DZ7_DOWNLOAD_TTL || 600);

/**
 * Field/collection mapping for the existing TZSim Store Firestore schema.
 *
 * Observed on the live site (store.html / customer.html):
 *   products: name, image, category, price
 *   orders:   orderId, productId, productName, productPrice, status,
 *             paymentStatus, accessStatus, downloadLink, userId
 *
 * Anything that could not be confirmed (for example the integrity hash field)
 * is listed as a candidate list instead of being invented. Override the whole
 * map with DZ7_SCHEMA_JSON (inline JSON) or DZ7_SCHEMA_FILE (path to JSON).
 * See docs/SCHEMA-MAPPING.md.
 */
export const defaultSchema = {
  ordersCollection: 'orders',
  productsCollection: 'products',

  // Field on the order document that stores the Firebase Auth uid.
  userFieldCandidates: ['userId', 'uid', 'user', 'customerId', 'customerUid'],

  // Status vocabularies. Values are compared case-insensitively / trimmed.
  approvedValues: ['approved', 'paid', 'complete', 'completed', 'delivered', 'granted', 'active', 'success', 'successful', 'available'],
  pendingValues: ['pending', 'processing', 'awaiting', 'awaiting-approval', 'review', 'in-review', 'submitted', 'new', 'unpaid', 'unverified'],
  rejectedValues: ['rejected', 'declined', 'cancelled', 'canceled', 'refunded', 'failed', 'revoked', 'denied', 'expired'],

  orderFields: {
    productId: ['productId', 'product', 'itemId', 'product_id'],
    productName: ['productName', 'productTitle', 'name', 'title'],
    status: ['status', 'orderStatus', 'approvalStatus'],
    paymentStatus: ['paymentStatus', 'payment', 'paymentState'],
    accessStatus: ['accessStatus', 'access', 'downloadStatus'],
    downloadLink: ['downloadLink', 'downloadUrl', 'fileUrl', 'packageUrl', 'zipUrl'],
    orderId: ['orderId', 'orderNumber', 'reference', 'id'],
    purchasedAt: ['createdAt', 'purchasedAt', 'orderDate', 'date'],
    approvedAt: ['approvedAt', 'approvedOn', 'updatedAt'],
    sha256: ['sha256', 'sha256Hash', 'fileSha256', 'hash', 'checksum', 'fileHash'],
    version: ['version', 'productVersion', 'fileVersion'],
    fileSizeBytes: ['fileSizeBytes', 'sizeBytes', 'bytes', 'fileSize'],
    fileName: ['fileName', 'filename', 'packageName'],
    note: ['note', 'adminNote', 'message']
  },

  productFields: {
    name: ['name', 'title', 'productName'],
    category: ['category', 'type', 'productCategory'],
    image: ['image', 'imageUrl', 'thumbnail', 'coverImage'],
    version: ['version', 'productVersion'],
    fileSizeBytes: ['fileSizeBytes', 'sizeBytes', 'fileSize', 'bytes'],
    sha256: ['sha256', 'fileSha256', 'hash', 'checksum', 'fileHash'],
    downloadLink: ['downloadLink', 'downloadUrl', 'fileUrl', 'packageUrl', 'zipUrl'],
    fileName: ['fileName', 'filename', 'packageName'],
    description: ['description', 'summary'],
    updatedAt: ['updatedAt', 'versionDate']
  }
};

function deepMerge(base, override) {
  if (!override || typeof override !== 'object' || Array.isArray(override)) return base;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [key, value] of Object.entries(override)) {
    const current = out[key];
    if (current && typeof current === 'object' && !Array.isArray(current) && value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = deepMerge(current, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function loadSchemaOverride() {
  try {
    if (env.DZ7_SCHEMA_JSON) return JSON.parse(env.DZ7_SCHEMA_JSON);
    if (env.DZ7_SCHEMA_FILE) {
      const file = path.resolve(env.DZ7_SCHEMA_FILE);
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  } catch (error) {
    console.error('[config] Could not parse the schema override:', error.message);
  }
  return null;
}

export const schema = deepMerge(defaultSchema, loadSchemaOverride());

/**
 * Hosts that download packages may be fetched from. The server streams the
 * bytes itself, so the customer never receives the storage URL.
 */
const builtinFileHosts = [
  'firebasestorage.googleapis.com',
  'storage.googleapis.com',
  'tzsim-store.firebaseapp.com',
  'tzsim-store.web.app'
];

const extraFileHosts = (env.DZ7_ALLOWED_HOSTS || '')
  .split(',')
  .map((host) => host.trim().toLowerCase())
  .filter(Boolean);

const allowedSuffixes = ['.googleapis.com', '.firebasestorage.app', '.firebaseapp.com', '.web.app'];

export function isAllowedFileHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host) return false;
  if (builtinFileHosts.includes(host) || extraFileHosts.includes(host)) return true;
  return allowedSuffixes.some((suffix) => host.endsWith(suffix));
}

const dataDir = path.resolve(env.DZ7_DATA_DIR || '.data');
let cachedSecret = null;

/**
 * HMAC key for short-lived download authorizations.
 * Prefers DZ7_SIGNING_SECRET; otherwise a random key is generated once and kept
 * on disk. Authorizations are short-lived, so a lost key only invalidates
 * in-flight downloads.
 */
export function signingSecret() {
  if (env.DZ7_SIGNING_SECRET) return env.DZ7_SIGNING_SECRET;
  if (cachedSecret) return cachedSecret;
  const file = path.join(dataDir, 'signing-secret');
  try {
    cachedSecret = fs.readFileSync(file, 'utf8').trim();
    if (cachedSecret) return cachedSecret;
  } catch {
    /* not created yet */
  }
  cachedSecret = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, cachedSecret, { mode: 0o600 });
    console.warn('[config] DZ7_SIGNING_SECRET is not set; generated a local signing key at', file);
  } catch (error) {
    console.warn('[config] Could not persist a signing key (download tokens will not survive a restart):', error.message);
  }
  return cachedSecret;
}

export const publicConfig = () => ({
  appName,
  firebase: firebaseWebConfig,
  demoMode,
  downloadTokenTtl,
  collections: {
    orders: schema.ordersCollection,
    products: schema.productsCollection
  },
  schemaConfirmed: Boolean(env.DZ7_SCHEMA_CONFIRMED === '1')
});

import { projectId } from './config.js';

/**
 * Minimal Firestore REST client.
 *
 * Every call is made with the *customer's own* Firebase ID token, so the
 * existing Firestore security rules apply unchanged: the server can only read
 * what that customer is allowed to read, and it reads it directly rather than
 * trusting a value supplied by the browser.
 */
const BASE = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;

export class FirestoreError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'FirestoreError';
    this.status = status;
    this.body = body;
  }
}

export function decodeValue(value) {
  if (!value || typeof value !== 'object') return null;
  if ('nullValue' in value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return Boolean(value.booleanValue);
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('timestampValue' in value) return value.timestampValue;
  if ('referenceValue' in value) return String(value.referenceValue).split('/').pop();
  if ('bytesValue' in value) return value.bytesValue;
  if ('geoPointValue' in value) return value.geoPointValue;
  if ('arrayValue' in value) {
    const values = value.arrayValue?.values || [];
    return values.map(decodeValue);
  }
  if ('mapValue' in value) return decodeFields(value.mapValue?.fields || {});
  return null;
}

export function decodeFields(fields) {
  const out = {};
  for (const [key, value] of Object.entries(fields || {})) out[key] = decodeValue(value);
  return out;
}

export function decodeDocument(document) {
  if (!document || !document.fields) return null;
  const segments = String(document.name || '').split('/');
  return { id: segments[segments.length - 1], ...decodeFields(document.fields) };
}

export function stringFilter(fieldPath, value) {
  return {
    fieldFilter: {
      field: { fieldPath },
      op: 'EQUAL',
      value: { stringValue: String(value) }
    }
  };
}

async function firestoreFetch(url, idToken, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${idToken}`,
      ...(init.headers || {})
    }
  });
  const text = await response.text();
  if (!response.ok) {
    let message = text.slice(0, 400);
    try {
      message = JSON.parse(text)?.error?.message || message;
    } catch {
      /* keep raw text */
    }
    throw new FirestoreError(message || `Firestore request failed (${response.status})`, response.status, text);
  }
  return text ? JSON.parse(text) : {};
}

/** Runs a structured query and returns decoded documents. */
export async function runQuery(collectionId, filters, idToken, { limit = 200 } = {}) {
  const structuredQuery = { from: [{ collectionId }], limit };
  if (filters.length === 1) structuredQuery.where = filters[0];
  else if (filters.length > 1) structuredQuery.where = { compositeFilter: { op: 'AND', filters } };

  const rows = await firestoreFetch(`${BASE}:runQuery`, idToken, {
    method: 'POST',
    body: JSON.stringify({ structuredQuery })
  });
  const list = Array.isArray(rows) ? rows : [];
  return list.map((row) => decodeDocument(row.document)).filter(Boolean);
}

/** Fetches one document; returns null when it does not exist or is unreadable. */
export async function getDocument(collectionId, id, idToken) {
  try {
    const doc = await firestoreFetch(`${BASE}/${encodeURIComponent(collectionId)}/${encodeURIComponent(id)}`, idToken, { method: 'GET' });
    return decodeDocument(doc);
  } catch (error) {
    if (error instanceof FirestoreError && error.status === 404) return null;
    throw error;
  }
}

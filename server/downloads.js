import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { downloadTokenTtl, isAllowedFileHost, signingSecret } from './config.js';

export class DownloadError extends Error {
  constructor(message, status = 400, code = 'download_error') {
    super(message);
    this.name = 'DownloadError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Issues a short-lived, signed authorization for ONE order.
 *
 * The token deliberately contains no package URL: the storage location is
 * re-resolved on the server from Firestore for every request, so a permanent
 * private URL is never handed to the browser.
 */
export function issueDownloadToken({ uid, orderId, productId = '' }) {
  const payload = {
    sub: String(uid),
    oid: String(orderId),
    pid: String(productId || ''),
    exp: Math.floor(Date.now() / 1000) + downloadTokenTtl,
    jti: crypto.randomUUID()
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', signingSecret()).update(body).digest('base64url');
  return { token: `${body}.${signature}`, expiresAt: payload.exp * 1000, expiresIn: downloadTokenTtl };
}

export function verifyDownloadToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) throw new DownloadError('Malformed download authorization', 403, 'token_malformed');
  const [body, signature] = parts;
  const expected = crypto.createHmac('sha256', signingSecret()).update(body).digest('base64url');
  const given = Buffer.from(signature, 'utf8');
  const wanted = Buffer.from(expected, 'utf8');
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) {
    throw new DownloadError('Invalid download authorization', 403, 'token_invalid');
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new DownloadError('Invalid download authorization', 403, 'token_invalid');
  }
  if (!payload || !payload.oid || !payload.sub) throw new DownloadError('Invalid download authorization', 403, 'token_invalid');
  if (Number(payload.exp) * 1000 <= Date.now()) {
    throw new DownloadError('This download authorization expired. Tap DOWNLOAD again.', 403, 'token_expired');
  }
  return payload;
}

/**
 * Short cache of resolved package locations so a resumable download does not
 * re-read Firestore for every HTTP range request. Nothing is cached beyond
 * one minute and only after the order has been fully authorized.
 */
const fileCache = new Map();
const FILE_CACHE_MS = 60_000;
const FILE_CACHE_MAX = 200;

export function rememberFile(orderId, info) {
  if (fileCache.size >= FILE_CACHE_MAX) {
    const oldest = fileCache.keys().next().value;
    if (oldest !== undefined) fileCache.delete(oldest);
  }
  fileCache.set(String(orderId), { info, expires: Date.now() + FILE_CACHE_MS });
}

export function recallFile(orderId) {
  const entry = fileCache.get(String(orderId));
  if (!entry) return null;
  if (entry.expires <= Date.now()) {
    fileCache.delete(String(orderId));
    return null;
  }
  return entry.info;
}

export function forgetFile(orderId) {
  fileCache.delete(String(orderId));
}

/** Opens the upstream package with an optional Range header. */
export async function openUpstream(url, rangeHeader) {
  let target;
  try {
    target = new URL(url);
  } catch {
    throw new DownloadError('The stored package location is not a valid URL.', 502, 'bad_url');
  }
  if (!/^https?:$/.test(target.protocol)) throw new DownloadError('Unsupported package protocol.', 502, 'bad_protocol');
  if (!isAllowedFileHost(target.hostname)) {
    throw new DownloadError(
      `Package host "${target.hostname}" is not allowed. Add it to DZ7_ALLOWED_HOSTS.`,
      502,
      'host_not_allowed'
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  let response;
  try {
    response = await fetch(target, {
      headers: rangeHeader ? { range: rangeHeader } : {},
      redirect: 'follow',
      signal: controller.signal
    });
  } catch (error) {
    throw new DownloadError(`Could not reach the package host: ${error.message}`, 502, 'upstream_unreachable');
  } finally {
    clearTimeout(timer);
  }

  if (response.url) {
    let finalHost = '';
    try {
      finalHost = new URL(response.url).hostname;
    } catch {
      finalHost = '';
    }
    if (!finalHost || !isAllowedFileHost(finalHost)) {
      await response.body?.cancel?.().catch(() => {});
      throw new DownloadError('The package host redirected to a location that is not allowed.', 502, 'redirect_not_allowed');
    }
  }

  if (response.status !== 200 && response.status !== 206) {
    await response.body?.cancel?.().catch(() => {});
    throw new DownloadError(`The package host responded with HTTP ${response.status}.`, 502, 'upstream_status');
  }
  return response;
}

/** Copies an upstream response to the client, preserving range semantics. */
export function pipeUpstream(res, upstream, extraHeaders = {}) {
  res.status(upstream.status);
  const passthrough = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];
  for (const header of passthrough) {
    const value = upstream.headers.get(header);
    if (value) res.setHeader(header, value);
  }
  res.setHeader('cache-control', 'private, no-store');
  for (const [key, value] of Object.entries(extraHeaders)) {
    if (value !== undefined && value !== null) res.setHeader(key, String(value));
  }
  if (!upstream.body) {
    res.end();
    return;
  }
  const stream = typeof upstream.body.getReader === 'function' ? Readable.fromWeb(upstream.body) : upstream.body;
  stream.on('error', () => {
    if (!res.headersSent) res.status(502).end();
    else res.destroy();
  });
  stream.pipe(res);
}

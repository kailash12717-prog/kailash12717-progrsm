import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appName, demoMode, publicConfig } from './config.js';
import { AuthError, authenticate, bearerToken, DEMO_SESSION_TOKEN, DEMO_USER } from './auth.js';
import { configuredUserField, evaluateAvailability, getOwnedOrder, listPurchases, normalizeSha256, productIdOf, resolveFileForOrder } from './purchases.js';
import { issueDownloadToken, openUpstream, pipeUpstream, recallFile, rememberFile, verifyDownloadToken, DownloadError } from './downloads.js';
import { demoFileInfo, demoOrder, demoPurchases, ensureDemoFiles } from './demo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const port = Number(process.env.PORT || 3000);

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);

app.use((req, res, next) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-frame-options', 'SAMEORIGIN');
  res.setHeader(
    'content-security-policy',
    [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'self'",
      "script-src 'self' https://apis.google.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://firestore.googleapis.com https://firebasestorage.googleapis.com",
      "worker-src 'self' blob:"
    ].join('; ')
  );
  next();
});

app.use(express.json({ limit: '64kb' }));

async function requireUser(req, res, next) {
  try {
    const idToken = bearerToken(req);
    req.idToken = idToken;
    req.user = await authenticate(idToken);
    next();
  } catch (error) {
    next(error);
  }
}

const api = express.Router();

api.get('/health', (req, res) => {
  res.json({ ok: true, app: appName, demoMode, time: new Date().toISOString() });
});

api.get('/config', (req, res) => {
  res.json({ ...publicConfig(), userField: configuredUserField() });
});

api.post('/auth/demo', (req, res, next) => {
  if (!demoMode) return next(new HttpError(404, 'Demo mode is disabled.'));
  res.json({ token: DEMO_SESSION_TOKEN, user: DEMO_USER });
});

api.get('/me', requireUser, (req, res) => {
  res.json({ user: req.user });
});

api.get('/purchases', requireUser, async (req, res) => {
  if (req.user.demo) {
    res.json({ purchases: demoPurchases(), demo: true, source: 'demo' });
    return;
  }
  const { purchases, userField } = await listPurchases(req.user.uid, req.idToken);
  res.json({ purchases, userField, demo: false, source: 'firestore' });
});

/**
 * Resolves and re-validates the package for an order on the server.
 * The browser never receives the storage URL.
 */
async function authorizeOrder(user, idToken, orderId) {
  if (user.demo) {
    const pkg = demoOrder(orderId);
    if (!pkg) throw new HttpError(404, 'Order not found.');
    const availability = evaluateAvailability({
      status: pkg.status,
      paymentStatus: pkg.paymentStatus,
      accessStatus: pkg.accessStatus
    });
    if (!availability.available) {
      throw new HttpError(403, `This order is not approved for download yet (${availability.reason}).`);
    }
    const info = demoFileInfo(orderId);
    if (!info) throw new HttpError(503, 'Demo package is still being prepared. Try again in a moment.');
    return { info, productId: pkg.id };
  }

  const order = await getOwnedOrder(user.uid, orderId, idToken);
  if (!order) throw new HttpError(404, 'That order does not exist on this account.');
  const availability = evaluateAvailability(order);
  if (!availability.available) {
    throw new HttpError(403, `This order is not approved for download yet (${availability.reason}).`);
  }
  const info = await resolveFileForOrder(order, idToken);
  if (!info.url) {
    throw new HttpError(409, 'The administrator has not attached a package file to this product yet (downloadLink is empty).');
  }
  return { info, productId: productIdOf(order) };
}

api.post('/download/authorize', requireUser, async (req, res) => {
  const orderId = String(req.body?.orderId || '').trim();
  if (!orderId) throw new HttpError(400, 'orderId is required.');

  const { info, productId } = await authorizeOrder(req.user, req.idToken, orderId);
  rememberFile(orderId, info);
  const issued = issueDownloadToken({ uid: req.user.uid, orderId, productId });
  res.json({
    downloadPath: `/api/download/stream?token=${encodeURIComponent(issued.token)}`,
    expiresAt: issued.expiresAt,
    expiresIn: issued.expiresIn,
    fileName: info.fileName || 'trainz-package.zip',
    fileSizeBytes: info.sizeBytes ?? null,
    expectedSha256: info.sha256 || null,
    version: info.version || '',
    productName: info.productName || ''
  });
});

function sanitizeFileName(name) {
  return String(name || 'trainz-package.zip')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .slice(0, 120) || 'trainz-package.zip';
}

function streamLocalFile(req, res, info) {
  let stat;
  try {
    stat = fs.statSync(info.localPath);
  } catch {
    throw new HttpError(410, 'The stored package file is no longer available.');
  }
  const total = stat.size;
  const headers = {
    'content-type': 'application/zip',
    'accept-ranges': 'bytes',
    'cache-control': 'private, no-store',
    'content-disposition': `attachment; filename="${sanitizeFileName(info.fileName)}"`,
    'x-dz7-sha256': info.sha256 || '',
    'x-dz7-filename': encodeURIComponent(info.fileName || '')
  };

  const rangeHeader = req.get('range');
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
    if (!match || (match[1] === '' && match[2] === '')) {
      res.writeHead(416, { 'content-range': `bytes */${total}` }).end();
      return;
    }
    let start = match[1] === '' ? null : Number(match[1]);
    let end = match[2] === '' ? null : Number(match[2]);
    if (start === null && end !== null) {
      start = Math.max(0, total - end);
      end = total - 1;
    }
    if (start === null) start = 0;
    if (end === null || end > total - 1) end = total - 1;
    if (start > end || start >= total) {
      res.writeHead(416, { 'content-range': `bytes */${total}` }).end();
      return;
    }
    res.writeHead(206, { ...headers, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${total}` });
    fs.createReadStream(info.localPath, { start, end })
      .on('error', () => res.destroy())
      .pipe(res);
    return;
  }

  res.writeHead(200, { ...headers, 'content-length': total });
  fs.createReadStream(info.localPath).on('error', () => res.destroy()).pipe(res);
}

api.get('/download/stream', requireUser, async (req, res) => {
  const payload = verifyDownloadToken(req.query.token);
  if (String(payload.sub) !== String(req.user.uid)) {
    throw new HttpError(403, 'This download authorization belongs to a different account.');
  }
  const orderId = String(payload.oid);

  let info = recallFile(orderId);
  if (!info) {
    const authorized = await authorizeOrder(req.user, req.idToken, orderId);
    info = authorized.info;
    rememberFile(orderId, info);
  }

  if (info.localPath) {
    streamLocalFile(req, res, info);
    return;
  }

  const upstream = await openUpstream(info.url, req.get('range'));
  pipeUpstream(res, upstream, {
    'content-disposition': `attachment; filename="${sanitizeFileName(info.fileName)}"`,
    'x-dz7-sha256': info.sha256 || '',
    'x-dz7-filename': encodeURIComponent(info.fileName || '')
  });
});

api.post('/download/verify', requireUser, async (req, res) => {
  const orderId = String(req.body?.orderId || '').trim();
  const provided = normalizeSha256(req.body?.sha256);
  if (!orderId) throw new HttpError(400, 'orderId is required.');
  if (!provided) throw new HttpError(400, 'A 64-character SHA-256 digest is required.');

  const { info } = await authorizeOrder(req.user, req.idToken, orderId);
  if (!info.sha256) {
    res.json({
      status: 'no-reference',
      match: null,
      expected: null,
      provided,
      message: 'No reference SHA-256 is stored for this product yet, so the downloaded digest cannot be compared.'
    });
    return;
  }
  const match = info.sha256 === provided;
  res.json({
    status: match ? 'match' : 'mismatch',
    match,
    expected: info.sha256,
    provided,
    message: match ? 'Package integrity verified.' : 'Package digest does not match the authorised reference.'
  });
});

app.use('/api', api);

const indexHtml = path.join(distDir, 'index.html');
if (fs.existsSync(indexHtml)) {
  app.use(
    express.static(distDir, {
      index: false,
      maxAge: '1y',
      immutable: true,
      setHeaders(res, filePath) {
        if (filePath.endsWith('.html')) res.setHeader('cache-control', 'no-cache');
      }
    })
  );
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    res.setHeader('cache-control', 'no-cache');
    res.sendFile(indexHtml);
  });
} else {
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res
      .status(503)
      .type('html')
      .send(
        '<!doctype html><meta charset="utf-8"><title>DANGER_ZONE_7 CLIENT</title>' +
          '<body style="background:#08090d;color:#fff;font-family:Arial,sans-serif;padding:40px">' +
          '<h1>DANGER_ZONE_7 CLIENT</h1><p>The client bundle has not been built yet.</p>' +
          '<p>Run <code>npm install &amp;&amp; npm run build</code> and restart the server.</p></body>'
      );
  });
}

app.use((error, req, res, next) => {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const status = Number.isInteger(error?.status) ? error.status : error instanceof AuthError ? 401 : error instanceof DownloadError ? error.status : 500;
  if (status >= 500) console.error('[api]', req.method, req.originalUrl.split('?')[0], '-', error?.message);
  res.status(status).json({
    error: error?.message || 'Unexpected server error.',
    code: error?.code || (error?.name === 'AuthError' ? 'unauthenticated' : undefined)
  });
});

if (demoMode) {
  await ensureDemoFiles();
  console.warn('[server] DEMO MODE is ON - sample data only, no real orders are read.');
}

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`[server] ${appName} listening on http://0.0.0.0:${port} (demo=${demoMode})`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

export default app;

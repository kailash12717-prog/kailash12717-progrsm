import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.DZ7_TEST_PORT || 4599);
const base = `http://127.0.0.1:${PORT}`;
const secret = 'dz7-test-signing-secret-0123456789abcdef';

let child;
let token = '';

async function waitForServer(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('server did not become ready');
}

const auth = () => ({ authorization: `Bearer ${token}` });

before(async () => {
  child = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(PORT),
      DZ7_DEMO_MODE: '1',
      DZ7_SIGNING_SECRET: secret,
      DZ7_DATA_DIR: '.data/test'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stderr.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`));
  await waitForServer();
  const response = await fetch(`${base}/api/auth/demo`, { method: 'POST' });
  assert.equal(response.status, 200, 'demo login must succeed in demo mode');
  const body = await response.json();
  token = body.token;
  assert.ok(token, 'demo login returns a session token');
});

after(() => {
  if (child) child.kill('SIGTERM');
});

test('health reports the app and demo mode', async () => {
  const response = await fetch(`${base}/api/health`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.demoMode, true);
});

test('purchases require an authenticated customer', async () => {
  const response = await fetch(`${base}/api/purchases`);
  assert.equal(response.status, 401);
  const body = await response.json();
  assert.ok(body.error);
});

test('a forged bearer token is rejected', async () => {
  const response = await fetch(`${base}/api/purchases`, {
    headers: { authorization: 'Bearer not-a-real-firebase-token' }
  });
  assert.equal(response.status, 401);
});

test('only approved purchases are downloadable', async () => {
  const response = await fetch(`${base}/api/purchases`, { headers: auth() });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(Array.isArray(body.purchases));
  const approved = body.purchases.filter((item) => item.downloadable);
  const locked = body.purchases.filter((item) => !item.downloadable);
  assert.ok(approved.length >= 3, 'approved demo orders are downloadable');
  assert.ok(locked.length >= 1, 'a pending order is listed but locked');
  for (const item of locked) {
    assert.ok(item.unavailableReason, 'locked orders explain why');
  }
  for (const item of approved) {
    assert.ok(item.productName && item.category, 'product metadata comes from the backend');
    assert.ok(item.fileSizeBytes > 0);
  }
});

test('an unapproved order cannot be authorized', async () => {
  const response = await fetch(`${base}/api/download/authorize`, {
    method: 'POST',
    headers: { ...auth(), 'content-type': 'application/json' },
    body: JSON.stringify({ orderId: 'DZ7-DEMO-1004' })
  });
  assert.equal(response.status, 403);
});

test("another customer's order id is not found", async () => {
  const response = await fetch(`${base}/api/download/authorize`, {
    method: 'POST',
    headers: { ...auth(), 'content-type': 'application/json' },
    body: JSON.stringify({ orderId: 'NOT-MY-ORDER-999' })
  });
  assert.equal(response.status, 404);
});

test('an approved order yields a short-lived download path, not a permanent URL', async () => {
  const response = await fetch(`${base}/api/download/authorize`, {
    method: 'POST',
    headers: { ...auth(), 'content-type': 'application/json' },
    body: JSON.stringify({ orderId: 'DZ7-DEMO-1001' })
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.match(body.downloadPath, /^\/api\/download\/stream\?token=/);
  assert.ok(!/^https?:/i.test(body.downloadPath), 'no absolute storage URL is exposed');
  assert.ok(body.expiresAt, 'authorization has an expiry');
  assert.ok(body.expectedSha256?.length === 64, 'reference digest is provided');
  assert.ok(body.fileSizeBytes > 0);
});

test('the authorized stream returns a real ZIP and supports range requests', async () => {
  const authorize = await fetch(`${base}/api/download/authorize`, {
    method: 'POST',
    headers: { ...auth(), 'content-type': 'application/json' },
    body: JSON.stringify({ orderId: 'DZ7-DEMO-1002' })
  });
  const { downloadPath, fileSizeBytes, expectedSha256 } = await authorize.json();

  const full = await fetch(`${base}${downloadPath}`, { headers: auth() });
  assert.equal(full.status, 200);
  assert.match(full.headers.get('content-type') || '', /zip/);
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  const bytes = Buffer.from(await full.arrayBuffer());
  assert.equal(bytes.length, fileSizeBytes);
  assert.equal(bytes.subarray(0, 2).toString(), 'PK', 'package is a real ZIP archive');

  const digest = (await import('node:crypto'))
    .createHash('sha256')
    .update(bytes)
    .digest('hex');
  assert.equal(digest, expectedSha256, 'streamed bytes match the published digest');

  const partial = await fetch(`${base}${downloadPath}`, {
    headers: { ...auth(), range: 'bytes=0-1023' }
  });
  assert.equal(partial.status, 206, 'range requests are honoured for resume');
  const slice = Buffer.from(await partial.arrayBuffer());
  assert.equal(slice.length, 1024);
  assert.equal(slice.toString('hex'), bytes.subarray(0, 1024).toString('hex'));
  assert.match(partial.headers.get('content-range') || '', /^bytes 0-1023\//);
});

test('the stream rejects a tampered authorization token', async () => {
  const authorize = await fetch(`${base}/api/download/authorize`, {
    method: 'POST',
    headers: { ...auth(), 'content-type': 'application/json' },
    body: JSON.stringify({ orderId: 'DZ7-DEMO-1001' })
  });
  const { downloadPath } = await authorize.json();
  const tampered = `${downloadPath.slice(0, -4)}beef`;
  const response = await fetch(`${base}${tampered}`, { headers: auth() });
  assert.equal(response.status, 403);
});

test('integrity verification accepts the correct digest and rejects a wrong one', async () => {
  const good = await fetch(`${base}/api/download/verify`, {
    method: 'POST',
    headers: { ...auth(), 'content-type': 'application/json' },
    body: JSON.stringify({
      orderId: 'DZ7-DEMO-1003',
      sha256: 'f'.repeat(64)
    })
  });
  assert.equal(good.status, 200);
  const mismatch = await good.json();
  assert.equal(mismatch.match, false);
  assert.equal(mismatch.status, 'mismatch');

  const authorize = await fetch(`${base}/api/download/authorize`, {
    method: 'POST',
    headers: { ...auth(), 'content-type': 'application/json' },
    body: JSON.stringify({ orderId: 'DZ7-DEMO-1003' })
  });
  const { expectedSha256 } = await authorize.json();
  const verified = await fetch(`${base}/api/download/verify`, {
    method: 'POST',
    headers: { ...auth(), 'content-type': 'application/json' },
    body: JSON.stringify({ orderId: 'DZ7-DEMO-1003', sha256: expectedSha256.toUpperCase() })
  });
  const body = await verified.json();
  assert.equal(body.match, true);
  assert.equal(body.status, 'match');
});

test('verification rejects a malformed digest', async () => {
  const response = await fetch(`${base}/api/download/verify`, {
    method: 'POST',
    headers: { ...auth(), 'content-type': 'application/json' },
    body: JSON.stringify({ orderId: 'DZ7-DEMO-1001', sha256: 'too-short' })
  });
  assert.equal(response.status, 400);
});

test('the app shell is served for the client', async () => {
  const response = await fetch(`${base}/`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /DANGER_ZONE_7 CLIENT/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Sha256, sha256Hex } from '../src/sha256.js';

const reference = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

test('sha256Hex matches node crypto for short input', () => {
  assert.equal(sha256Hex('abc'), reference(Buffer.from('abc')));
  assert.equal(sha256Hex(''), reference(Buffer.from('')));
});

test('sha256Hex matches node crypto for a 1 MiB payload', () => {
  const payload = crypto.randomBytes(1024 * 1024);
  assert.equal(sha256Hex(payload), reference(payload));
});

test('incremental hashing across odd chunk sizes matches a single digest', () => {
  const payload = crypto.randomBytes(200_003);
  const hasher = new Sha256();
  let offset = 0;
  const sizes = [1, 7, 1024, 65536, 3, 100_000];
  let index = 0;
  while (offset < payload.length) {
    const size = sizes[index % sizes.length];
    hasher.update(payload.subarray(offset, Math.min(offset + size, payload.length)));
    offset += size;
    index += 1;
  }
  assert.equal(hasher.digestHex(), reference(payload));
});

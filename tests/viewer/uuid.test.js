import assert from 'node:assert/strict';
import test from 'node:test';
import { webcrypto } from 'node:crypto';
import { createUuid } from '../../viewer/src/lib/uuid.js';

function useCrypto(t, crypto) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: crypto });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor);
    else delete globalThis.crypto;
  });
}

test('UUID generation uses the native implementation when available', t => {
  const expected = '12345678-1234-4234-8234-123456789abc';
  const crypto = {
    randomUUID() { assert.equal(this, crypto); return expected; },
    getRandomValues() { assert.fail('Native UUID generation should be preferred'); },
  };
  useCrypto(t, crypto);
  assert.equal(createUuid(), expected);
});

test('HTTP-compatible UUIDs use secure random bytes with version 4 and RFC variant bits', t => {
  const crypto = {
    getRandomValues(bytes) {
      assert.equal(this, crypto);
      assert.ok(bytes instanceof Uint8Array);
      assert.equal(bytes.length, 16);
      return bytes.fill(255);
    },
  };
  useCrypto(t, crypto);
  assert.equal(createUuid(), 'ffffffff-ffff-4fff-bfff-ffffffffffff');
  crypto.getRandomValues = bytes => bytes.fill(0);
  assert.equal(createUuid(), '00000000-0000-4000-8000-000000000000');
});

test('UUID fallback produces distinct well-formed IDs without randomUUID', t => {
  useCrypto(t, { getRandomValues: bytes => webcrypto.getRandomValues(bytes) });
  const ids = Array.from({ length: 1000 }, createUuid);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('missing secure randomness fails explicitly instead of using weak random IDs', t => {
  useCrypto(t, undefined);
  assert.throws(createUuid, /secure random ID generation/);
});

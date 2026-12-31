import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword, hashToken, newToken, verifyPassword } from './crypto.js';

test('a password verifies against its own hash only', async () => {
  const stored = await hashPassword('correct horse battery');
  assert.match(stored, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await verifyPassword('correct horse battery', stored), true);
  assert.equal(await verifyPassword('wrong password', stored), false);
});

test('an account without a password opens with none', async () => {
  for (const none of [null, undefined, '']) assert.equal(await verifyPassword('anything', none), false);
  // This password matches this one-byte hash, as 1 in 256 do. A hash that short must not count.
  assert.equal(await verifyPassword('guess-935', 'scrypt$16384$8$1$AAAA$AA=='), false);
});

test('tokens are random and hash the same way as the Go services', () => {
  const a = newToken();
  assert.match(a, /^trc_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, newToken());
  // Same digest as authn.HashToken("trc_example") in services/internal/authn.
  assert.equal(hashToken('trc_example'), '18c9bab505b390bedac28c40dc8bc62220c2916c37248d67b4c0b4797a16b8cc');
});

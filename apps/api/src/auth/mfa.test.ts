import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appLink, codeFor, fromBase32, hashRecovery, newRecoveryCodes, newSecret, stepAt, stepOf, toBase32 } from './mfa.js';

test('codes match the examples in RFC 6238', () => {
  const secret = toBase32(Buffer.from('12345678901234567890'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']] as const) {
    assert.equal(codeFor(secret, stepAt(seconds * 1000)), code);
  }
});

test('base32 goes there and back', () => {
  const secret = newSecret();
  assert.equal(secret.length, 32);
  assert.equal(toBase32(fromBase32(secret)), secret);
});

test('a code works for its half minute and the ones beside it, once', () => {
  const secret = newSecret();
  const now = 1_800_000_000_000;
  const step = stepAt(now);
  assert.equal(stepOf(secret, codeFor(secret, step), 0, now), step);
  assert.equal(stepOf(secret, codeFor(secret, step - 1), 0, now), step - 1);
  assert.equal(stepOf(secret, codeFor(secret, step + 1), 0, now), step + 1);
  assert.equal(stepOf(secret, codeFor(secret, step - 3), 0, now), null);
  assert.equal(stepOf(secret, codeFor(secret, step), step, now), null, 'used already');
  assert.equal(stepOf(secret, 'abcdef', 0, now), null);
  assert.equal(stepOf(secret, '', 0, now), null);
});

test('recovery codes are all different and forgive how they are typed', () => {
  const codes = newRecoveryCodes();
  assert.equal(new Set(codes).size, 10);
  assert.match(codes[0], /^[a-z2-7]{5}-[a-z2-7]{5}$/);
  assert.equal(hashRecovery(codes[0]), hashRecovery(` ${codes[0].toUpperCase().replace('-', ' ')}`));
});

test('the app link names Trace and the account', () => {
  assert.equal(appLink('ABC', 'a+b@example.com'), 'otpauth://totp/Trace%3Aa%2Bb%40example.com?secret=ABC&issuer=Trace');
});

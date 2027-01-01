import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpException } from '@nestjs/common';
import { LoginThrottle } from './login-throttle.js';

const MAX = 10; // AUTH_LOGIN_MAX_ATTEMPTS default

test('lets attempts through until the failures pile up', () => {
  const t = new LoginThrottle();
  for (let i = 0; i < MAX; i++) {
    t.check('1.2.3.4', 'a@x.com'); // does not throw
    t.fail('1.2.3.4', 'a@x.com');
  }
  assert.throws(() => t.check('1.2.3.4', 'a@x.com'), (e) => e instanceof HttpException && (e as HttpException).getStatus() === 429);
});

test('a success clears the count', () => {
  const t = new LoginThrottle();
  for (let i = 0; i < MAX; i++) t.fail('1.2.3.4', 'a@x.com');
  assert.throws(() => t.check('1.2.3.4', 'a@x.com'));
  t.clear('1.2.3.4', 'a@x.com');
  t.check('1.2.3.4', 'a@x.com'); // no longer throws
});

test('counts are separate per address and per email, case-insensitive', () => {
  const t = new LoginThrottle();
  for (let i = 0; i < MAX; i++) t.fail('1.2.3.4', 'A@x.com');
  // Same address, different email: free.
  t.check('1.2.3.4', 'b@x.com');
  // Same email, different address: free.
  t.check('9.9.9.9', 'a@x.com');
  // Same email, different case: blocked (same key).
  assert.throws(() => t.check('1.2.3.4', 'a@x.com'));
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sealLogin, sealVariables } from './environments.js';

const seal = (s: string) => `sealed(${s})`;

test('secrets are sealed, and kept when sent back without a value', () => {
  const first = sealVariables([{ name: 'user', value: 'ann' }, { name: 'password', value: 'pizza', secret: true }], [], seal);
  assert.deepEqual(first, [{ name: 'user', value: 'ann' }, { name: 'password', sealed: 'sealed(pizza)' }]);
  assert.deepEqual(sealVariables([{ name: 'password', secret: true }], first, seal), [{ name: 'password', sealed: 'sealed(pizza)' }]);
  // Turning a secret into plain text never shows what it was.
  assert.deepEqual(sealVariables([{ name: 'password' }], first, seal), [{ name: 'password', value: '' }]);
});

test('names that would not work are refused', () => {
  const why = (v: { name: string; value?: string; secret?: boolean }[]) => {
    try {
      sealVariables(v, [], seal);
      return '';
    } catch (e) {
      return (e as Error).message;
    }
  };
  assert.match(why([{ name: 'my key', value: 'x' }]), /can't name a variable/);
  assert.match(why([{ name: 'random', value: 'x' }]), /made by Trace/);
  assert.match(why([{ name: 'a', value: '1' }, { name: 'a', value: '2' }]), /two variables named a/);
  assert.match(why([{ name: 'key', secret: true }]), /give the secret key a value/);
});

test("the browser's login is sealed, kept when it isn't sent, and taken away only when asked", () => {
  const first = sealLogin({ user: ' ann ', password: 'gate' }, null, seal);
  assert.deepEqual(first, { user: 'ann', sealed: 'sealed(gate)' });
  assert.deepEqual(sealLogin({ user: 'bob' }, first, seal), { user: 'bob', sealed: 'sealed(gate)' });
  assert.equal(sealLogin(undefined, first, seal), first);
  assert.equal(sealLogin(null, first, seal), null);
  // At another address the saved password isn't used again.
  assert.throws(() => sealLogin({ user: 'ann' }, first, seal, true), /another site/);
  assert.throws(() => sealLogin(undefined, first, seal, true), /another site/);
  assert.equal(sealLogin(null, first, seal, true), null);
  assert.deepEqual(sealLogin({ user: 'ann', password: 'new' }, first, seal, true), { user: 'ann', sealed: 'sealed(new)' });
  assert.throws(() => sealLogin({ user: 'ann' }, null, seal), /needs a password/);
  assert.throws(() => sealLogin({ user: 'a:b', password: 'x' }, null, seal), /without a colon/);
});

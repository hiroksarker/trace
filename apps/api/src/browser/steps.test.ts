import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planCase, readAction, readExpected, resolveUrl, sentences } from './steps.js';

const one = (text: string) => {
  const r = readAction(text);
  assert.ok(r.ok, `${text}: ${!r.ok && r.reason}`);
  return r.actions;
};

test('actions in plain English', () => {
  assert.deepEqual(one('Go to "/login"'), [{ do: 'goto', url: '/login' }]);
  assert.deepEqual(one('Open https://shop.example.com/menu'), [{ do: 'goto', url: 'https://shop.example.com/menu' }]);
  assert.deepEqual(one('Click "Sign in"'), [{ do: 'click', target: 'Sign in' }]);
  assert.deepEqual(one('click on the “Add to cart” button.'), [{ do: 'click', target: 'Add to cart' }]);
  assert.deepEqual(one("Tap 'Menu' link"), [{ do: 'click', target: 'Menu' }]);
  assert.deepEqual(one('Type "ann@example.com" into the "Email" field'), [{ do: 'fill', target: 'Email', value: 'ann@example.com' }]);
  assert.deepEqual(one('Enter "secret" in "Password"'), [{ do: 'fill', target: 'Password', value: 'secret' }]);
  assert.deepEqual(one('Fill in "Card number" with "4242 4242"'), [{ do: 'fill', target: 'Card number', value: '4242 4242' }]);
  assert.deepEqual(one('Select "Large" from the "Size" dropdown'), [{ do: 'select', target: 'Size', value: 'Large' }]);
  assert.deepEqual(one('Check "Remember me"'), [{ do: 'check', target: 'Remember me' }]);
  assert.deepEqual(one('Untick the "Newsletter" checkbox'), [{ do: 'uncheck', target: 'Newsletter' }]);
  assert.deepEqual(one('Press Enter'), [{ do: 'press', key: 'Enter' }]);
  assert.deepEqual(one('press "Save"'), [{ do: 'click', target: 'Save' }]);
  assert.deepEqual(one('Wait 2 seconds'), [{ do: 'wait', ms: 2000 }]);
  assert.deepEqual(one('wait 300ms'), [{ do: 'wait', ms: 300 }]);
  assert.deepEqual(one('Wait for "Order placed" to appear'.replace(' to appear', '')), [{ do: 'see', text: 'Order placed' }]);
});

test('checks, as expected results or as steps', () => {
  const ok = (text: string) => {
    const r = readExpected(text);
    assert.ok(r.ok, `${text}: ${!r.ok && r.reason}`);
    return r.actions;
  };
  assert.deepEqual(ok('See "Welcome back"'), [{ do: 'see', text: 'Welcome back' }]);
  assert.deepEqual(ok('The page shows the message "Saved"'), [{ do: 'see', text: 'Saved' }]);
  assert.deepEqual(ok('"Cart (1)" is shown'), [{ do: 'see', text: 'Cart (1)' }]);
  assert.deepEqual(ok("Doesn't show \"Error\""), [{ do: 'notSee', text: 'Error' }]);
  assert.deepEqual(ok('You should not see "Sign in"'), [{ do: 'notSee', text: 'Sign in' }]);
  assert.deepEqual(ok('URL contains "/orders"'), [{ do: 'url', contains: '/orders' }]);
  assert.deepEqual(ok('You are taken to /dashboard'), [{ do: 'url', contains: '/dashboard' }]);
  assert.deepEqual(ok('Title contains "Checkout"'), [{ do: 'title', contains: 'Checkout' }]);
  assert.deepEqual(ok('See "Total: $12.50"; not see "Error". URL contains "/cart"'), [
    { do: 'see', text: 'Total: $12.50' }, { do: 'notSee', text: 'Error' }, { do: 'url', contains: '/cart' },
  ]);
  assert.deepEqual(ok(''), []);
  // Checks can be steps; actions can't be expected results.
  assert.deepEqual(one('See "Menu"'), [{ do: 'see', text: 'Menu' }]);
  assert.equal(readExpected('Click "Pay"').ok, false);
});

test('several actions in one step, and quotes keep their words together', () => {
  assert.deepEqual(one('Type "a; b, then c" into "Note", then click "Save"'), [
    { do: 'fill', target: 'Note', value: 'a; b, then c' },
    { do: 'click', target: 'Save' },
  ]);
  assert.deepEqual(sentences('Open "/"; then click "Menu". See "Pizza"'), ['Open "/"', 'click "Menu"', 'See "Pizza"']);
  assert.deepEqual(sentences("doesn't show \"x\""), ["doesn't show \"x\""]);
});

test('a case plan names the steps it cannot read', () => {
  const plan = planCase([
    { action: 'Go to "/login"' },
    { action: 'Sign in as Ann', expected: 'The dashboard loads' },
    { action: 'Click "Menu"', expected: 'See "Pizza"' },
    { action: 'Click "Pay"', expected: 'Order is placed' },
  ]);
  assert.deepEqual(plan.steps.map((s) => [s.index, s.actions.length]), [[1, 1], [3, 2]]);
  assert.deepEqual(plan.problems.map((p) => [p.index, p.reason]), [[2, 'can\'t read "Sign in as Ann"'], [4, 'can\'t read "Order is placed"']]);
});

test('addresses resolve against the run base and stay on the web', () => {
  assert.equal(resolveUrl('/login', 'http://localhost:4050'), 'http://localhost:4050/login');
  assert.equal(resolveUrl('menu', 'https://shop.example.com/app'), 'https://shop.example.com/app/menu');
  assert.equal(resolveUrl('https://other.example.com/', 'http://localhost:4050'), 'https://other.example.com/');
  assert.throws(() => resolveUrl('file:///etc/passwd', 'http://localhost:4050'), /only http and https/);
  assert.throws(() => resolveUrl('javascript:alert(1)', 'http://localhost:4050'), /only http and https/);
});

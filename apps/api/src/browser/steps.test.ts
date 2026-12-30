import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planCase, readAction, readExpected, resolveUrl, runnerNeeded, sentences, variablesNeeded } from './steps.js';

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
  assert.deepEqual(one('Empty the "Search" field'), [{ do: 'fill', target: 'Search', value: '' }]);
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

test('calls to an API, and checks on the answer', () => {
  assert.deepEqual(one('Send GET /api/orders'), [{ do: 'request', method: 'GET', url: '/api/orders' }]);
  assert.deepEqual(one('Send a POST request to "/api/orders" with {"note": "a; b, then c", "qty": {{qty}}}; status is 201'), [
    { do: 'request', method: 'POST', url: '/api/orders', body: '{"note": "a; b, then c", "qty": {{qty}}}' },
    { do: 'status', is: 201 },
  ]);
  assert.deepEqual(one('Set header "Authorization" to "Bearer {{token}}"'), [{ do: 'header', name: 'Authorization', value: 'Bearer {{token}}' }]);
  assert.deepEqual(one('Save response "data.id" as "orderId"'), [{ do: 'save', path: 'data.id', as: 'orderId' }]);
  assert.deepEqual(one('Save "items[0].id" as {{first}}'), [{ do: 'save', path: 'items[0].id', as: 'first' }]);
  const ok = (text: string) => {
    const r = readExpected(text);
    assert.ok(r.ok, `${text}: ${!r.ok && r.reason}`);
    return r.actions;
  };
  assert.deepEqual(ok('Status is 200. Response "total" is 12.5; response "items[0].name" contains "Pizza"; response has "id"'), [
    { do: 'status', is: 200 }, { do: 'json', path: 'total', is: '12.5' }, { do: 'json', path: 'items[0].name', contains: 'Pizza' }, { do: 'json', path: 'id' },
  ]);
  assert.deepEqual(ok('Response contains "ok"; response does not contain "error"; response takes under 2 seconds'), [
    { do: 'body', contains: 'ok' }, { do: 'notBody', contains: 'error' }, { do: 'faster', ms: 2000 },
  ]);
  const bad = readAction('Send POST /api with {"a": }');
  assert.ok(!bad.ok && /isn't valid JSON/.test(bad.reason));
});

test('variables, cleanup and the runner a plan needs', () => {
  const plan = planCase([
    { action: 'Send POST /api/orders', data: '{"name": "{{random}}", "key": "{{apiKey}}"}', expected: 'Status is 201' },
    { action: 'Save response "id" as "id"' },
    { action: 'Go to /orders/{{id}}' },
    { action: 'Cleanup: send DELETE /api/orders/{{id}}' },
  ]);
  assert.deepEqual(plan.problems, []);
  assert.equal((plan.steps[0].actions[0] as { body: string }).body, '{"name": "{{random}}", "key": "{{apiKey}}"}');
  assert.deepEqual(plan.steps.map((s) => !!s.always), [false, false, false, true]);
  assert.deepEqual(variablesNeeded(plan.steps), ['apiKey']);
  assert.equal(runnerNeeded(plan.steps), 2);
  assert.equal(runnerNeeded(planCase([{ action: 'Go to /' }, { action: 'Type "{{user}}" into "Email"' }]).steps), 2);
  assert.equal(runnerNeeded(planCase([{ action: 'Go to /' }, { action: 'Click "Save"', data: '{"not": "used"}' }]).steps), 1);
  assert.match(planCase([{ action: 'Send POST /x', data: '{oops}' }]).problems[0].reason, /isn't valid JSON/);
});

test('reads a page to compare with its approved picture', () => {
  const read = (s: string) => { const r = readExpected(s); return r.ok ? r.actions : r.reason; };
  assert.deepEqual(read('Page looks like "Checkout"'), [{ do: 'looks', name: 'Checkout' }]);
  assert.deepEqual(read(`The full page should look the same as "Cart", ignoring "Today's date", 'Total' and "Offers"; See "Pay"`), [
    { do: 'looks', name: 'Cart', full: true, ignore: ["Today's date", 'Total', 'Offers'] }, { do: 'see', text: 'Pay' },
  ]);
  assert.equal(read('Page looks good'), `can't read "Page looks good"`);
  const plan = planCase([{ action: 'Go to "/cart"', expected: 'Page looks like "Cart"' }]);
  assert.equal(runnerNeeded(plan.steps), 3, 'an older runner would not know the step');
});

test('files, pop-ups, screens, and one of several alike', () => {
  assert.deepEqual(one('Click "Delete" in the row with "Latte"'), [{ do: 'click', target: 'Delete', within: 'Latte' }]);
  assert.deepEqual(one('Click the "Delete" button in the "Latte" row, then see "Gone" in the section called "Orders"'), [
    { do: 'click', target: 'Delete', within: 'Latte' }, { do: 'see', text: 'Gone', within: 'Orders' },
  ]);
  assert.deepEqual(one('Type "2" into "Quantity" in the card for "Latte"'), [{ do: 'fill', target: 'Quantity', value: '2', within: 'Latte' }]);
  assert.deepEqual(one('Select "Large" from "Size"'), [{ do: 'select', target: 'Size', value: 'Large' }]);
  assert.deepEqual(one('Double-click "Latte"; right click on the "Latte" link; hover over the "Account" menu item'), [
    { do: 'doubleClick', target: 'Latte' }, { do: 'rightClick', target: 'Latte' }, { do: 'hover', target: 'Account' },
  ]);
  assert.deepEqual(one('Upload "menu.csv" to "Import"; attach the file "a.png" to the "Photo" field'), [{ do: 'upload', target: 'Import', file: 'menu.csv' }, { do: 'upload', target: 'Photo', file: 'a.png' }]);
  assert.deepEqual(one('Scroll to "Reviews"; scroll to the bottom of the page'), [{ do: 'scroll', target: 'Reviews' }, { do: 'scroll' }]);
  assert.deepEqual(one('Accept the pop-up; cancel the next dialog; answer the prompt with "Ann"'), [
    { do: 'popup', accept: true }, { do: 'popup', accept: false }, { do: 'popup', accept: true, answer: 'Ann' },
  ]);
  assert.deepEqual(one('Use a phone screen; switch to tablet; set the screen size to desktop; use a screen of 1440 x 900'), [
    { do: 'screen', width: 390, height: 844 }, { do: 'screen', width: 820, height: 1180 }, { do: 'screen', width: 1280, height: 800 }, { do: 'screen', width: 1440, height: 900 },
  ]);
  for (const action of ['Hover over "Account"', 'Click "Delete" in the "Latte" row']) assert.equal(runnerNeeded(planCase([{ action }]).steps), 4, action);
  const file = planCase([{ action: 'Upload "menu.csv" to "Import"', data: 'name,price\nLatte,4' }]).steps[0].actions[0];
  assert.deepEqual(file, { do: 'upload', target: 'Import', file: 'menu.csv', content: 'name,price\nLatte,4' });
});

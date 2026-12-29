import assert from 'node:assert/strict';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import { planCase } from '../browser/steps.js';
import { toPlaywright } from './playwright.js';

test('a suite as a Playwright file that parses, with nothing a case says able to run as code', () => {
  const evil = "x'); process.exit(1); // */ `${1}`";
  const out = toPlaywright('Smoke\nprocess.exit(1)', 'http://localhost:4050', [
    { ref: 'WEB-TC-1', title: evil, blocked: null, plan: planCase([{ action: `Go to "/login"\nType "{{user}} ${evil}" into "Email"`, expected: 'See "Hi {{user}}"; URL contains "/menu"' }]) },
    {
      ref: 'WEB-TC-2', title: 'Order', blocked: null,
      plan: planCase([
        { action: 'Send POST /api/orders with {"qty": {{qty}}, "note": "for {{user}}"}', expected: 'Status is 201; response "id" is 7' },
        { action: 'Save response "id" as "id"' }, { action: 'Cleanup: send DELETE /api/orders/{{id}}' },
      ]),
    },
    { ref: 'WEB-TC-3', title: 'Later', blocked: 'step 1: can\'t read "x\ny"', plan: { steps: [], problems: [] } },
  ], ['user', 'qty']);
  transformSync(out, { loader: 'ts' });
  assert.doesNotMatch(out, /^\s*process\.exit/m);
  assert.match(out, /field\(page, "Email"\)\.fill\(v\["user"\] \+ /);
  assert.match(out, /send\(page, "POST", "\/api\/orders", headers, \{ "qty": value\(v\["qty"\]\), "note": "for " \+ v\["user"\] \}\)/);
  assert.match(out, /\} finally \{\n    \/\/ 3\. Cleanup: send DELETE/);
  assert.match(out, /test\.fixme\("WEB-TC-3 Later"/);
  assert.match(out, /"user": process\.env\.TEST_USER \?\? ''/);
});

test('a suite that signs in first, with rows, files and pop-ups', () => {
  const plan = planCase([
    { action: 'Use a phone screen; accept the pop-up; click "Delete" in the row with "Latte"', expected: 'See "Sold out" in the "Tea" row' },
    { action: 'Upload "menu.csv" to "Import"; hover over "Account"; scroll to the bottom; type "2" into "Quantity" in the card for "Pasta"' },
  ]);
  assert.deepEqual(plan.problems, []);
  const signIn = { ref: 'WEB-TC-1', title: 'Sign in', blocked: null, plan: planCase([{ action: 'Go to "/login"; type "{{password}}" into "Password"' }]) };
  const out = toPlaywright('Smoke', null, [signIn, { ref: 'WEB-TC-2', title: 'Order', blocked: null, plan }], ['password'], signIn);
  transformSync(out, { loader: 'ts' });
  assert.equal(out.match(/await signIn\(page\);/g)?.length, 1, 'the test that signs in does not sign in twice');
  assert.match(out, /async function signIn\(page: Page\) \{\n  const v = variables\(\);/);
  assert.match(out, /await nearClickable\(page, "Delete", "Latte"\)\.click\(\)/);
  assert.match(out, /nearField\(page, "Quantity", "Pasta"\)\.fill\("2"\)/);
  assert.match(out, /page\.once\('dialog', \(d\) => d\.accept\(\)\)/);
});

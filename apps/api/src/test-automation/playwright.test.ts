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

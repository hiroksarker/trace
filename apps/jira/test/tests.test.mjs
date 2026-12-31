// Runs the panel as Forge does, with Jira's side of the bridge played here, and reads what it asks Jira to draw.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
// A browser fills in the page's own address; Node has none.
const NodeRequest = globalThis.Request;
globalThis.Request = class extends NodeRequest {
  constructor(url, init) {
    super(new URL(url, 'https://acme.example.com'), init);
  }
};
const words = (doc) => (doc.type === 'String' ? [doc.props.text] : (doc.children ?? []).flatMap(words));

async function draw(status, value) {
  let doc;
  const asked = [];
  globalThis.window = globalThis.self = globalThis;
  globalThis.__bridge = {
    callBridge: async (name, payload) => {
      if (name === 'getContext') return { extension: { type: 'jira:issueContext', issue: { key: 'WEB-7' } } };
      if (name === 'reconcile') doc = payload.forgeDoc;
      if (name === 'fetchProduct') {
        asked.push(payload.restPath);
        return { body: JSON.stringify({ value }), headers: { 'content-type': 'application/json' }, status, statusText: '', isAttachment: false };
      }
    },
  };
  const file = require.resolve('../dist/tests.cjs');
  delete require.cache[file];
  require(file);
  for (let i = 0; i < 100 && !(doc && asked.length && !words(doc).includes('Loading…')); i++) await new Promise((r) => setTimeout(r, 10));
  return { asked, doc, text: words(doc).join(' ') };
}

test('it lists the test cases Trace put on the ticket', async () => {
  const { asked, doc, text } = await draw(200, {
    version: 1, url: 'https://trace.example.com/?item=WEB-7', total: 4, counts: { passed: 1, failed: 1, blocked: 0, skipped: 0, untested: 1 },
    tests: [{ ref: 'WEB-TC-2', title: 'Pay by card', status: 'failed', run: 'WEB-RUN-1' }, { ref: 'WEB-TC-3', title: 'Pay by phone', status: 'untested', run: null }, { ref: 'WEB-TC-9' }],
  });
  assert.deepEqual(asked, ['/rest/api/3/issue/WEB-7/properties/trace-tests']);
  assert.match(text, /1 of 4 passed .*Failed .*WEB-TC-2 · WEB-RUN-1 Pay by card .*Not run .*WEB-TC-3 Pay by phone .*and 1 more .*Open in Trace/);
  assert.match(JSON.stringify(doc), /https:\/\/trace\.example\.com\/\?item=WEB-7/);
});

test('a list someone else wrote on the ticket can bring no link that runs code', async () => {
  const { doc, text } = await draw(200, { version: 1, url: 'javascript:alert(1)', total: 1, counts: {}, tests: [{ ref: 'WEB-TC-2', title: { a: 1 }, status: 'x' }] });
  assert.match(text, /WEB-TC-2/);
  assert.doesNotMatch(JSON.stringify(doc), /javascript:|Open in Trace/);
  assert.match((await draw(200, 'nonsense')).text, /No test case in Trace is tagged/);
});

test('it says so when no test case is tagged, or Jira refuses', async () => {
  assert.match((await draw(200, { version: 1, total: 0, tests: [], counts: {} })).text, /No test case in Trace is tagged/);
  assert.match((await draw(404)).text, /No test case in Trace is tagged/);
  assert.match((await draw(403)).text, /Jira answered 403/);
});

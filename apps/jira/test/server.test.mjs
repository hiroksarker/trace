// The app's own side, with Forge's storage and Jira played here.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import Module, { createRequire } from 'node:module';
import { beforeEach, test } from 'node:test';

const store = new Map();
let admin = true;
let answer = 200;
let asked = [];
const jira = (who) => ({
  requestJira: async (path, init) => {
    asked.push([who, init?.method ?? 'GET', path, init?.body && JSON.parse(init.body)]);
    if (path.includes('mypermissions')) return { ok: true, status: 200, json: async () => ({ permissions: { ADMINISTER: { havePermission: admin } } }) };
    return { ok: answer < 300, status: answer };
  },
});
const ours = {
  '@forge/api': {
    __esModule: true, default: { asApp: () => jira('app'), asUser: () => jira('person') },
    route: (parts, ...values) => parts.reduce((s, p, i) => s + p + (i < values.length ? encodeURIComponent(values[i]) : ''), ''),
    webTrigger: { getUrl: async () => 'https://site.webtrigger.atlassian.app/public/abc' },
  },
  '@forge/kvs': { kvs: { get: async (k) => store.get(k), set: async (k, v) => void store.set(k, v), delete: async (k) => void store.delete(k),
    getSecret: async (k) => store.get(`secret:${k}`), setSecret: async (k, v) => void store.set(`secret:${k}`, v), deleteSecret: async (k) => void store.delete(`secret:${k}`) } },
};
const load = Module._load;
Module._load = (name, ...rest) => ours[name] ?? load(name, ...rest);
const { receive, setup } = createRequire(import.meta.url)('../dist/server.cjs');
Module._load = load;

const call = (functionKey) => setup({ call: { functionKey }, context: {} }, {});
const connect = async () => JSON.parse(Buffer.from((await call('connect')).code.replace('trace1.', ''), 'base64url'));
const message = (key, value, time = Date.now()) => {
  const body = typeof value === 'string' ? value : JSON.stringify(value);
  const mark = createHmac('sha256', Buffer.from(key, 'base64')).update(`${time}.${body}`).digest('hex');
  return { method: 'POST', body, headers: { 'X-Webtrigger-Timestamp': [String(time)], 'x-webtrigger-signature': [`sha256=${mark}`] } };
};
const list = { version: 1, url: 'https://trace.example.com/?item=WEB-7', total: 1, counts: { passed: 1 }, tests: [{ ref: 'WEB-TC-1', title: 'Pay', status: 'passed', run: 'WEB-RUN-1', more: 'x' }] };

beforeEach(() => {
  store.clear();
  asked = [];
  admin = true;
  answer = 200;
});

test('a signed list goes on its ticket, with only what the app knows', async () => {
  const { u, k } = await connect();
  assert.equal(u, 'https://site.webtrigger.atlassian.app/public/abc');
  assert.deepEqual(await receive(message(k, { type: 'hello' })), { outputKey: 'ok' });
  asked = [];
  assert.deepEqual(await receive(message(k, { type: 'tests', issue: 'WEB-7', list })), { outputKey: 'ok' });
  const [[who, method, path, value]] = asked;
  assert.deepEqual([who, method, path], ['app', 'PUT', '/rest/api/3/issue/WEB-7/properties/trace-tests']);
  assert.deepEqual(value.tests, [{ ref: 'WEB-TC-1', title: 'Pay', status: 'passed', run: 'WEB-RUN-1' }]);
  assert.ok((await call('state')).heard);
});

test('nothing happens without the right signature, or with an old one', async () => {
  const { k } = await connect();
  asked = [];
  const good = message(k, { type: 'tests', issue: 'WEB-7', list });
  const wrong = [
    { ...good, headers: {} }, { ...good, body: good.body.replace('Pay', 'Pray') }, { method: 'GET' },
    message(Buffer.alloc(32).toString('base64'), { type: 'hello' }), message(k, { type: 'hello' }, Date.now() - 6 * 60_000), message(k, { type: 'hello' }, Date.now() + 6 * 60_000),
  ];
  for (const m of wrong) assert.deepEqual(await receive(m), { outputKey: 'refused' });
  await connect();
  assert.deepEqual(await receive(good), { outputKey: 'refused' }, 'a new code ends the old one');
  await call('disconnect');
  assert.deepEqual(await receive(good), { outputKey: 'refused' });
  assert.equal(asked.filter(([who]) => who === 'app').length, 0);
});

test('what Trace never sends is refused, and Jira\'s answers are told apart', async () => {
  const { k } = await connect();
  for (const v of ['{', 'null', { type: 'other' }, { type: 'tests', issue: 'WEB-7' }, { type: 'tests', issue: '../WEB-7', list }, { type: 'tests', issue: 'WEB-7', list: { ...list, tests: Array(500).fill({ title: 'é'.repeat(200) }) } }]) {
    assert.deepEqual(await receive(message(k, v)), { outputKey: 'bad' });
  }
  for (const [status, outputKey] of [[404, 'missing'], [403, 'later'], [500, 'later']]) {
    answer = status;
    assert.deepEqual(await receive(message(k, { type: 'tests', issue: 'WEB-7', list })), { outputKey });
  }
});

test('only a Jira administrator can connect, disconnect or look', async () => {
  admin = false;
  for (const f of ['state', 'connect', 'disconnect']) await assert.rejects(call(f), /Only a Jira administrator/);
  assert.equal(store.size, 0);
});

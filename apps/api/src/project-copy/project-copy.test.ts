import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { migrationsDir } from '../db/migrate.js';
import { merge, traceAddress, translate, unsafeUrl } from './merge.js';
import { COPY, inProject, LEFT_BEHIND } from './tables.js';
import { RemoteError, TraceClient } from './trace-client.js';

test('a field changed here stays, and the rest takes the new value', () => {
  const last = { title: 'Pay', description: 'old', priority: 'low' };
  const now = { title: 'Pay by card', description: 'old', priority: 'low' };
  const m = merge(['title', 'description', 'priority'], now, last, { title: 'Pay now', description: 'new', priority: 'low' });
  assert.deepEqual(m.set, { description: 'new' });
  assert.deepEqual(m.kept, ['title']);
  assert.equal(m.snapshot.title, 'Pay', 'the next copy still knows it was changed here');
  // Changed here only: nothing came to choose between, so there is nothing to tell.
  assert.deepEqual(merge(['title'], now, last, last).kept, []);
  // The same change on both sides is no difference, and from then on it follows the other side again.
  const both = merge(['title'], now, last, now);
  assert.deepEqual([both.set, both.kept, both.snapshot.title], [{}, [], 'Pay by card']);
});

test('a page keeps its text, content and version together', () => {
  const last = { title: 'Plan', body: 'a', content: { t: 'a' }, version: 1 };
  const m = merge(['title', 'body', 'content', 'version'], { ...last, body: 'mine', version: 2 }, last,
    { title: 'New plan', body: 'b', content: { t: 'b' }, version: 2 }, ['body', 'content', 'version']);
  assert.deepEqual(m.set, { title: 'New plan' });
  assert.deepEqual(m.kept, ['body']);
});

test('ids are translated wherever they are in a row', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((x) => `${x.repeat(8)}-0000-4000-8000-000000000000`);
  assert.deepEqual(translate({ who: a, fields: { x: [a, c] } }, new Map([[a, b]])), { who: b, fields: { x: [b, c] } });
});

test('a link that runs a script is not taken', () => {
  for (const u of ['javascript:alert(1)', ' JavaScript:x', 'data:text/html,x']) assert.ok(unsafeUrl(u), u);
  for (const u of ['https://example.com', '/WEB-DOC-3', null]) assert.ok(!unsafeUrl(u));
});

test('a shared Trace only sends to public addresses, and a personal one also nearby', () => {
  assert.equal(traceAddress('https://trace.example.com/x', false).origin, 'https://trace.example.com');
  for (const u of ['http://trace.example.com', 'https://127.0.0.1', 'https://localhost']) assert.throws(() => traceAddress(u, false), (e) => e instanceof Error, u);
  for (const u of ['http://localhost:8080', 'http://192.168.1.4:8080', 'http://mini.local:8080', 'https://trace.example.com']) traceAddress(u, true);
  for (const u of ['http://trace.example.com', 'http://8.8.8.8', 'ftp://localhost', 'https://a:b@trace.example.com']) assert.throws(() => traceAddress(u, true), (e) => e instanceof Error, u);
});

test('a call that got lost is sent again, and a refusal is not', async () => {
  process.env.TRACE_COPY_PRIVATE = 'true';
  const answers = [new Response('', { status: 502 }), new Response('{"ok":true}')];
  const client = (f: typeof fetch) => new TraceClient(new URL('https://t.example.com'), 'token', null, undefined, f, [0, 0]);
  assert.deepEqual(await client(async () => answers.shift()!).call('GET', '/me'), { ok: true });
  let calls = 0;
  const no = client(async () => (calls++, new Response('{"message":"no"}', { status: 403 })));
  await assert.rejects(no.call('GET', '/me'), (e) => e instanceof RemoteError && e.message === 'no');
  assert.equal(calls, 1);
  const away = client(async () => new Response(null, { status: 302, headers: { location: 'https://evil.example.com' } }));
  await assert.rejects(away.call('GET', '/me'), /another address/);
  delete process.env.TRACE_COPY_PRIVATE;
});

test('everything that belongs to a project is copied, or left behind for a reason', () => {
  const sql = readdirSync(migrationsDir()).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(join(migrationsDir(), f), 'utf8')).join('\n').replace(/--.*$/gm, '');
  const refs = new Map<string, Set<string>>();
  const add = (table: string, body: string) => {
    const to = refs.get(table) ?? refs.set(table, new Set()).get(table)!;
    for (const m of body.matchAll(/REFERENCES\s+(\w+)/gi)) to.add(m[1]);
  };
  for (const m of sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(\w+) \(([\s\S]*?)\n\);/g)) add(m[1], m[2]);
  for (const m of sql.matchAll(/ALTER TABLE (\w+)([^;]*);/g)) add(m[1], m[2]);
  // Projects themselves, and what is one level up.
  const above = new Set(['workspaces', 'users', 'accounts', 'projects', 'user_groups']);
  const inside = new Set(['projects']);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [table, to] of refs) if (!inside.has(table) && !above.has(table) && [...to].some((t) => inside.has(t))) grew = !!inside.add(table);
  }
  inside.delete('projects');
  assert.ok(inside.size > 60, `${inside.size}`);
  assert.deepEqual([...inside].filter((t) => !COPY[t] && !LEFT_BEHIND[t]), [], 'add the new table to COPY or LEFT_BEHIND in project-copy/tables.ts');
  assert.deepEqual(Object.keys(COPY).filter((t) => LEFT_BEHIND[t]), []);
});

test('a table comes after the ones that lead it to its project', () => {
  const order = Object.keys(COPY);
  for (const [t, spec] of Object.entries(COPY)) if (spec.via) assert.ok(order.indexOf(spec.via[1]) < order.indexOf(t), t);
  assert.match(inProject('item_comment_reactions', 't', 1), /item_comments.*work_items.*project_id = \$1/);
});

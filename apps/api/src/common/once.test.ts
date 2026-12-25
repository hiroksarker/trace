import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Queryable } from '../db/db.service.js';
import { once } from './once.js';

/** Just enough of the request_keys table. */
function table() {
  const rows = new Map<string, { done: boolean; answer: unknown }>();
  const db = {
    async query(sql: string, [account, key, answer]: unknown[] = []) {
      const id = `${account} ${key}`;
      if (sql.startsWith('INSERT')) {
        if (rows.has(id)) return { rowCount: 0, rows: [] };
        rows.set(id, { done: false, answer: null });
        return { rowCount: 1, rows: [{ key }] };
      }
      if (sql.startsWith('SELECT')) return { rowCount: 1, rows: [rows.get(id)] };
      if (sql.startsWith('UPDATE')) rows.set(id, { done: true, answer: answer === null ? null : JSON.parse(answer as string) });
      if (sql.startsWith('DELETE FROM request_keys WHERE account_id')) rows.delete(id);
      return { rowCount: 1, rows: [] };
    },
  };
  return db as unknown as Queryable;
}

test('a change sent twice happens once, and both get the same answer', async () => {
  const db = table();
  let made = 0;
  const create = async () => ({ ref: `SHOP-${++made}` });
  assert.deepEqual(await once(db, 'a', 'k1', create), { ref: 'SHOP-1' });
  assert.deepEqual(await once(db, 'a', 'k1', create), { ref: 'SHOP-1' });
  assert.equal(made, 1);
});

test('keys belong to one account, and another key is another change', async () => {
  const db = table();
  let made = 0;
  const create = async () => ++made;
  await once(db, 'a', 'k1', create);
  await once(db, 'b', 'k1', create);
  await once(db, 'a', 'k2', create);
  assert.equal(made, 3);
});

test('a change that failed can be tried again', async () => {
  const db = table();
  await assert.rejects(once(db, 'a', 'k1', async () => { throw new Error('no title'); }), /no title/);
  assert.equal(await once(db, 'a', 'k1', async () => 'saved'), 'saved');
});

test('a repeat that arrives while the first is still being saved is told to wait', async () => {
  const db = table();
  let finish = () => {};
  const first = once(db, 'a', 'k1', () => new Promise<string>((r) => (finish = () => r('saved'))));
  await new Promise((r) => setImmediate(r));
  await assert.rejects(once(db, 'a', 'k1', async () => 'twice'), /being saved already/);
  finish();
  assert.equal(await first, 'saved');
});

test('an answer too big to keep comes back empty, without making the change again', async () => {
  const db = table();
  let made = 0;
  const big = async () => (made++, 'x'.repeat(70_000));
  await once(db, 'a', 'k1', big);
  assert.deepEqual(await once(db, 'a', 'k1', big), {});
  assert.equal(made, 1);
});

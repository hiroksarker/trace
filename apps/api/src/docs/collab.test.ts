import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Y from 'yjs';
import { sameJson } from './adf.js';
import { CollabService, authorize, checkLiveState, MAX_LIVE_BYTES } from './collab.js';
import { hashToken } from '../auth/crypto.js';
import type { DbService } from '../db/db.service.js';

const PAGE = '11111111-1111-4111-8111-111111111111';
const WS = '22222222-2222-4222-8222-222222222222';

/** A database that answers the few queries live editing makes. */
function fakeDb(opts: { role?: string; permissions?: string[]; member?: boolean; page?: boolean }) {
  return {
    query: async (sql: string, params: unknown[]) => {
      if (sql.includes('UPDATE tokens')) {
        return params[0] === hashToken('good')
          ? { rows: [{ id: 't', kind: 'session', name: null, workspace_id: null, auth_method: 'password', account_id: 'a', email: 'pat@example.com', account_name: 'Pat' }] }
          : { rows: [] };
      }
      if (sql.includes('FROM doc_pages d JOIN projects')) return { rows: opts.page === false ? [] : [{ workspace_id: WS, key: 'WEB' }] };
      if (sql.includes('FROM users u JOIN workspaces')) return { rows: opts.member === false ? [] : [{ id: 'u', role: opts.role ?? 'member', sso_ok: true }] };
      if (sql.includes('project_access')) return { rows: [{ key: 'WEB', permissions: opts.permissions ?? ['browse', 'edit_items'], role: 'Developer' }] };
      throw new Error(`unexpected query: ${sql}`);
    },
  } as unknown as DbService;
}

test('live editing lets editors in, viewers watch, and keeps everyone else out', async () => {
  const editor = await authorize(fakeDb({}), PAGE, 'good');
  assert.deepEqual(editor, { readOnly: false, context: { pageId: PAGE, actor: 'pat@example.com' } });
  assert.equal((await authorize(fakeDb({ role: 'viewer' }), PAGE, 'good')).readOnly, true);
  assert.equal((await authorize(fakeDb({ permissions: ['browse'] }), PAGE, 'good')).readOnly, true);
  await assert.rejects(authorize(fakeDb({}), PAGE, 'bad'), /token/);
  await assert.rejects(authorize(fakeDb({}), 'not-a-page', 'good'), /unknown page/);
  await assert.rejects(authorize(fakeDb({ page: false }), PAGE, 'good'), /unknown page/);
  await assert.rejects(authorize(fakeDb({ member: false }), PAGE, 'good'), /not a member/);
  await assert.rejects(authorize(fakeDb({ permissions: [] }), PAGE, 'good'), /unknown page/);
});

test('a live draft must be a Yjs update of a sensible size', () => {
  const doc = new Y.Doc();
  doc.getXmlFragment('default').insert(0, [new Y.XmlElement('paragraph')]);
  assert.doesNotThrow(() => checkLiveState(Y.encodeStateAsUpdate(doc)));
  assert.throws(() => checkLiveState(new Uint8Array([1, 2, 3, 250, 250])));
  assert.throws(() => checkLiveState(new Uint8Array(MAX_LIVE_BYTES + 1)), /too large/);
});

test('documents compare equal whatever order their keys come back in', () => {
  assert.equal(sameJson({ type: 'doc', attrs: { a: 1, b: [1, { c: 2 }] } }, { attrs: { b: [1, { c: 2 }], a: 1 }, type: 'doc' }), true);
  assert.equal(sameJson({ a: 1 }, { a: 2 }), false);
  assert.equal(sameJson({ a: [1, 2] }, { a: [2, 1] }), false);
  assert.equal(sameJson(null, null), true);
  assert.equal(sameJson(null, {}), false);
});

test('an open connection follows its person: closed without access, watching without the right to edit', async () => {
  const service = new CollabService({} as DbService);
  const connection = (recheck: () => Promise<unknown>) => ({ readOnly: false, closed: false, context: { recheck }, close() { this.closed = true; } });
  const gone = connection(async () => { throw new Error('unknown page'); });
  const demoted = connection(async () => ({ readOnly: true }));
  const editor = connection(async () => ({ readOnly: false }));
  const outage = connection(async () => { throw new Error('connect ECONNREFUSED'); });
  service.hocuspocus.documents.set('p', { getConnections: () => [gone, demoted, editor, outage] } as never);
  await service.recheck();
  assert.deepEqual([gone, demoted, editor, outage].map((c) => [c.closed, c.readOnly]), [[true, false], [false, true], [false, false], [false, false]]);
  service.hocuspocus.documents.clear();
});

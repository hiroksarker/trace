import { beforeEach, expect, test } from 'vitest';
import * as offline from './client';
import { resetStore, store } from './store';

const ME = { account: { id: 'acc', email: 'mira@example.com', name: 'Mira' }, workspaces: [{ id: 'ws', user_id: 'u1' }] };
const WHO = { account: 'acc', workspace: 'ws' };
const FLOW = [
  { id: 's1', name: 'To do', stage: 'todo', side: false }, { id: 's2', name: 'Doing', stage: 'in_progress', side: false }, { id: 's3', name: 'Done', stage: 'done', side: false },
];

/** A small Trace: tickets, comments and a run, that can be cut off. */
class Server {
  up = true;
  /** Does the work, then loses the answer on the way back. */
  dropAnswer = false;
  refuse: ((method: string, path: string) => { status: number; message: string } | null) | null = null;
  items: Record<string, any>[] = [
    { ref: 'SHOP-1', id: 'i1', title: 'Pay by card', status: 'todo', state_id: 's1', state: 'To do', priority: 'high', assignee_id: null, labels: ['card'], fields: { f1: 'a' }, sprint_id: null, type: 'story' },
  ];
  comments: Record<string, { id: string; body: string; parent_id: string | null }[]> = { 'SHOP-1': [] };
  seen = new Map<string, unknown>();
  log: string[] = [];
  send: offline.Send = async (path, init) => {
    if (!this.up) throw new offline.Unreachable('down');
    const method = init.method ?? 'GET';
    const key = (init.headers as Record<string, string> | undefined)?.['idempotency-key'];
    if (key && this.seen.has(key)) return structuredClone(this.seen.get(key));
    const no = method !== 'GET' && this.refuse?.(method, path);
    if (no) throw Object.assign(new Error(no.message), { status: no.status, body: {} });
    const answer = structuredClone(this.do(method, path, init.body ? JSON.parse(init.body as string) : null));
    if (method !== 'GET') this.log.push(`${method} ${path}`);
    if (key) this.seen.set(key, answer);
    if (this.dropAnswer && method !== 'GET') {
      this.dropAnswer = false;
      this.up = false;
      throw new offline.Unreachable('lost');
    }
    return answer;
  };
  do(method: string, path: string, body: any): any {
    const [, ref, part] = /^\/items\/([^/]+)(\/.*)?$/.exec(path) ?? [];
    const item = this.items.find((i) => i.ref === ref);
    if (path === '/projects/SHOP/workflow') return FLOW;
    if (path === '/projects/SHOP/items' && method === 'POST') {
      const made = { status: 'todo', state_id: 's1', state: 'To do', priority: 'medium', ...body, ref: `SHOP-${this.items.length + 1}`, id: `i${this.items.length + 1}` };
      this.items.push(made);
      this.comments[made.ref] = [];
      return made;
    }
    if (path.startsWith('/projects/SHOP/items')) return this.items;
    if (!item) throw Object.assign(new Error('not found'), { status: 404 });
    if (!part && method === 'GET') return item;
    if (!part && method === 'PATCH') {
      const { state, assigneeId, fields, ...rest } = body;
      const to = FLOW.find((s) => s.id === state);
      return Object.assign(item, rest, to && { state_id: to.id, state: to.name, status: to.stage }, assigneeId !== undefined && { assignee_id: assigneeId }, fields && { fields: { ...item.fields, ...fields } });
    }
    if (part === '/activity') return { comments: this.comments[ref], attachments: [], worklogs: [], watchers: [], time: { spent: 0, remaining: null } };
    if (part === '/comments') {
      const c = { id: crypto.randomUUID(), body: body.body, parent_id: body.parentId ?? null };
      this.comments[ref].push(c);
      return { id: c.id };
    }
    throw Object.assign(new Error('not found'), { status: 404 });
  }
}

let server: Server;
const kept: Record<string, string> = {};
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => void (kept[k] = v), removeItem: (k: string) => void delete kept[k] },
  fetch: async () => {
    if (!server.up) throw new TypeError('no network');
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  },
});

const read = (path: string) => offline.read<any>(WHO, path, server.send);
const write = (method: string, path: string, body?: unknown) => offline.write<any>(WHO, path, { method, body: body === undefined ? undefined : JSON.stringify(body) }, server.send);
const back = async () => {
  server.up = true;
  await offline.look();
  await offline.sync();
};
const left = () => offline.getState().changes;

beforeEach(async () => {
  offline.reset();
  resetStore();
  for (const k of Object.keys(kept)) delete kept[k];
  server = new Server();
  await offline.start(ME, server.send);
  for (const p of ['/projects/SHOP/workflow', '/projects/SHOP/items', '/items/SHOP-1', '/items/SHOP-1/activity']) await read(p);
});

test('a page read before still opens without the server; one never read says so', async () => {
  server.up = false;
  expect((await read('/items/SHOP-1')).title).toBe('Pay by card');
  expect(offline.getState().online).toBe(false);
  await expect(read('/items/SHOP-9')).rejects.toThrow('isn’t on this device yet');
});

test('a change shows everywhere at once, waits, and goes when the server is back', async () => {
  server.up = false;
  const answer = await write('PATCH', '/items/SHOP-1', { state: 's2' });
  expect(answer).toMatchObject({ state: 'Doing', status: 'in_progress' });
  expect((await read('/projects/SHOP/items'))[0]).toMatchObject({ state: 'Doing', state_id: 's2' });
  expect(server.items[0].state).toBe('To do');
  await back();
  expect(server.items[0].state).toBe('Doing');
  expect(left()).toEqual([]);
});

test('a ticket made offline can be opened, commented on and changed, and gets its real number', async () => {
  server.up = false;
  const made = await write('POST', '/projects/SHOP/items', { type: 'bug', title: 'Total is wrong' });
  expect(made.ref).toMatch(/^SHOP-9\d{6}$/);
  await write('POST', `/items/${made.ref}/comments`, { body: 'Seen on the tram' });
  await write('PATCH', `/items/${made.ref}`, { priority: 'critical' });
  expect(await read(`/items/${made.ref}`)).toMatchObject({ title: 'Total is wrong', priority: 'critical', state: 'To do' });
  expect((await read(`/items/${made.ref}/activity`)).comments[0].body).toBe('Seen on the tram');
  expect((await read('/projects/SHOP/items')).map((i: any) => i.ref)).toEqual([made.ref, 'SHOP-1']);
  const names: { from: string; to: string }[] = [];
  const stop = offline.onNews((n) => names.push(...n.renamed));
  await back();
  stop();
  expect(server.items[1]).toMatchObject({ ref: 'SHOP-2', title: 'Total is wrong', priority: 'critical' });
  expect(server.comments['SHOP-2'][0].body).toBe('Seen on the tram');
  expect(names).toContainEqual({ from: made.ref.split('-')[1], to: '2' });
  // A page still open under the old number finds the real one.
  expect((await read(`/items/${made.ref}`)).ref).toBe('SHOP-2');
});

test('a reply to a comment written offline goes under the real comment', async () => {
  server.up = false;
  const { id } = await write('POST', '/items/SHOP-1/comments', { body: 'First' });
  await write('POST', '/items/SHOP-1/comments', { body: 'Second', parentId: id });
  await back();
  const [first, second] = server.comments['SHOP-1'];
  expect(second.parent_id).toBe(first.id);
});

test('an answer lost on the way back does not make the change twice', async () => {
  server.dropAnswer = true;
  await write('POST', '/items/SHOP-1/comments', { body: 'Once' });
  expect(left()).toHaveLength(1);
  await back();
  expect(server.comments['SHOP-1']).toHaveLength(1);
  expect(left()).toEqual([]);
});

test('the same field changed by a teammate asks; other fields go through', async () => {
  server.up = false;
  await write('PATCH', '/items/SHOP-1', { title: 'Pay by card, mine' });
  await write('PATCH', '/items/SHOP-1', { priority: 'low' });
  Object.assign(server.items[0], { title: 'Pay by card, theirs', state_id: 's3', state: 'Done' });
  await back();
  expect(server.items[0]).toMatchObject({ title: 'Pay by card, theirs', priority: 'low', state: 'Done' });
  expect(left()[0].clash).toEqual([{ field: 'title', mine: 'Pay by card, mine', theirs: 'Pay by card, theirs' }]);
  await offline.keepMine(left()[0]);
  await offline.sync();
  expect(server.items[0].title).toBe('Pay by card, mine');
});

test('keeping theirs drops only the field both changed', async () => {
  server.up = false;
  await write('PATCH', '/items/SHOP-1', { title: 'Mine', priority: 'low' });
  server.items[0].title = 'Theirs';
  await back();
  await offline.keepTheirs(left()[0]);
  await offline.sync();
  expect(server.items[0]).toMatchObject({ title: 'Theirs', priority: 'low' });
  expect(left()).toEqual([]);
});

test('two offline changes to one field do not clash with each other', async () => {
  server.up = false;
  await write('PATCH', '/items/SHOP-1', { title: 'One' });
  await write('PATCH', '/items/SHOP-1', { title: 'Two' });
  await back();
  expect(server.items[0].title).toBe('Two');
  expect(left()).toEqual([]);
});

test('custom fields are compared one by one', async () => {
  server.up = false;
  await write('PATCH', '/items/SHOP-1', { fields: { f1: 'mine' } });
  server.items[0].fields = { f1: 'a', f2: 'theirs' };
  await back();
  expect(server.items[0].fields).toEqual({ f1: 'mine', f2: 'theirs' });
});

test('a refused change waits for the person with the reason, and does not hold up the others', async () => {
  server.up = false;
  const made = await write('POST', '/projects/SHOP/items', { title: 'No' });
  await write('POST', `/items/${made.ref}/comments`, { body: 'On something refused' });
  await write('POST', '/items/SHOP-1/comments', { body: 'Fine' });
  server.refuse = (_m, path) => (path === '/projects/SHOP/items' ? { status: 400, message: 'Severity is required' } : null);
  await back();
  expect(server.comments['SHOP-1'].map((c) => c.body)).toEqual(['Fine']);
  expect(left().map((c) => c.error)).toEqual(['Severity is required', undefined]);
  // What the server refused is not shown as if it were there.
  expect(await read('/projects/SHOP/items')).toHaveLength(1);
  await offline.drop(left()[0]);
  expect(left()).toEqual([]);
});

test('something that cannot wait says it needs a connection', async () => {
  server.up = false;
  await expect(write('POST', '/projects/SHOP/sprints/s/start', {})).rejects.toThrow('needs a connection');
  expect(left()).toEqual([]);
});

test('changes wait for their own account when the sign-in ran out', async () => {
  server.up = false;
  await write('PATCH', '/items/SHOP-1', { priority: 'low' });
  server.refuse = () => ({ status: 401, message: 'sign in' });
  await back();
  expect(offline.getState().signIn).toBe(true);
  // Someone else signs in on this device: they see none of it, and send none of it.
  server.refuse = null;
  await offline.start({ ...ME, account: { id: 'other' } } as never, server.send);
  await offline.sync();
  expect(left()).toEqual([]);
  expect(server.items[0].priority).toBe('high');
  expect(await (await store()).get('answers', 'acc ws /items/SHOP-1')).toBeUndefined();
  await offline.start(ME, server.send);
  await offline.sync();
  expect(server.items[0].priority).toBe('low');
});

test('signing out clears this device', async () => {
  server.up = false;
  await write('PATCH', '/items/SHOP-1', { priority: 'low' });
  await offline.forget(true);
  expect(left()).toEqual([]);
  await expect(read('/items/SHOP-1')).rejects.toThrow('isn’t on this device yet');
});

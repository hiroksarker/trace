import { tr } from '../i18n';
import { baseOf, clashes, type Context, kindOf, madeUp, show, TEMP_FROM } from './overlay';
import { type Change, store } from './store';

/**
 * Between the app and the API. Reads come from the server and are kept here, so they still answer without it. Changes
 * go straight to the server; without a connection they wait here, show as if they were saved, and go when it is back.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

/** The server could not be reached, so nothing is known about what it did. */
export class Unreachable extends Error {}

/** The API's answer to a request, or an error with `status`; `Unreachable` when there was none. */
export type Send = (path: string, init: RequestInit, workspace: string) => Promise<Json>;

export interface Who { account: string; workspace: string }

export interface State {
  /** False once the server could not be reached, until it answers again. */
  online: boolean;
  /** Changes on this device that the server doesn't have. */
  changes: Change[];
  sending: boolean;
  /** Set when the sign-in ran out while changes wait. */
  signIn: boolean;
}

// The browser's own word for "offline" isn't used: Trace may run on this very computer, which works without a network.
let state: State = { online: true, changes: [], sending: false, signIn: false };
const listeners = new Set<() => void>();
export const getState = () => state;
export const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((fn) => fn());
};

/** What the open page should do when the server has news: `reload`, and the new names of things made here. */
type News = { renamed: { from: string; to: string }[] };
const readers = new Set<(n: News) => void>();
export const onNews = (fn: (n: News) => void) => (readers.add(fn), () => void readers.delete(fn));

const tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('trace-offline');
tabs?.addEventListener('message', (e: MessageEvent<'changes' | News>) => {
  void refresh();
  if (e.data !== 'changes') readers.forEach((fn) => fn(e.data as News));
});

/** Browsers only have `crypto.randomUUID` on https and localhost. */
function uuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return [...b].map((x, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + x.toString(16).padStart(2, '0')).join('');
}

let me: { account: string } | null = null;
const mine = (all: Change[]) => all.filter((c) => c.account === (me?.account ?? account())).sort((a, b) => a.n! - b.n!);
async function refresh() {
  set({ changes: mine(await (await store()).all('changes')) });
}
const told = async () => {
  await refresh();
  tabs?.postMessage('changes');
};

/** The account this device last signed in with. */
export const account = () => (typeof localStorage === 'undefined' ? '' : localStorage.getItem('trace.account') ?? '');

/** Admins' records of what everyone did, and how people sign in, should not stay on a device. */
const NEVER = /^\/(audit|tokens|auth|server|workspace)\b/;

const idOf = (who: Who, path: string) => `${who.account} ${path === '/me' ? '' : who.workspace} ${path}`;

export async function kept(who: Who, path: string): Promise<Json | undefined> {
  const a = await (await store()).get('answers', idOf(who, path));
  return a && JSON.parse(a.text);
}

export async function context(who: Who): Promise<Context> {
  const self = await kept(who, '/me');
  return {
    meId: self?.workspaces.find((w: Json) => w.id === who.workspace)?.user_id ?? '',
    meName: self?.account.name || self?.account.email || tr('Me'),
    kept: (path) => kept(who, path),
  };
}

/** Changes that still count: all but those the person must decide on, which show as the server has them. */
const waiting = (who: Who) => state.changes.filter((c) => c.workspace === who.workspace && !c.error && !c.clash);

/** Something made here may have its real name by now. */
async function realPath(path: string): Promise<string> {
  if (!/9\d{6}|[0-9a-f]{8}-/.test(path)) return path;
  return (await (await store()).all('renamed')).reduce((p, r) => p.replaceAll(r.from, r.to), path);
}

async function fromHere(who: Who, path: string): Promise<Json> {
  const c = await context(who);
  const changes = waiting(who);
  const answer = (await kept(who, path)) ?? (await madeUp(path, changes, c));
  if (answer === undefined) throw new Unreachable(tr('You are offline, and this isn’t on this device yet. What you open with a connection stays here for next time.'));
  return show(path, answer, changes, c);
}

/** Reads a page: from the server when it answers, from this device when not. */
export async function read<T>(who: Who, asked: string, send: Send): Promise<T> {
  const path = await realPath(asked);
  const isHere = async () => (await (await store()).get('answers', idOf(who, path))) !== undefined;
  const made = /-9\d{6}\b|\/docs\/9\d{6}\b/.test(path);
  // Once it is known that the server is away, what is here answers at once.
  if (made || (!state.online && (await isHere()))) return fromHere(who, path);
  let answer: Json;
  try {
    // With an answer here there is no need to wait long for a server that restarts.
    answer = await send(path, (await isHere()) ? { signal: AbortSignal.timeout(20_000) } : {}, who.workspace);
  } catch (err) {
    if (err instanceof Unreachable) {
      away();
      return fromHere(who, path);
    }
    // Gone, or no longer theirs to see.
    if ([403, 404].includes((err as { status?: number }).status ?? 0)) await (await store()).remove('answers', idOf(who, path));
    throw err;
  }
  here();
  const changes = waiting(who);
  const text = JSON.stringify(answer);
  if (who.account && !NEVER.test(path)) void store().then((s) => s.put('answers', { id: idOf(who, path), text, at: Date.now() })).catch(() => undefined);
  return changes.length ? show(path, JSON.parse(text), changes, await context(who)) : answer;
}

/** A file, such as a picture on a ticket: kept once it was shown. */
export async function file(who: Who, asked: string, fetchIt: (path: string) => Promise<Blob>): Promise<Blob> {
  const path = await realPath(asked);
  const s = await store();
  const waitingFile = state.changes.find((c) => c.file && c.tempId && path.endsWith(c.tempId));
  if (waitingFile) return waitingFile.file!;
  const have = await s.get('files', idOf(who, path));
  if (have) return have.blob;
  try {
    const blob = await fetchIt(path);
    if (who.account && blob.size < 30_000_000) void s.put('files', { id: idOf(who, path), blob, at: Date.now() }).catch(() => undefined);
    return blob;
  } catch (err) {
    if (!(err instanceof Unreachable)) throw err;
    throw new Unreachable(tr('You are offline, and this file isn’t on this device yet.'));
  }
}

function nextTemp(): number {
  const n = Number(localStorage.getItem('trace.tempNumber') ?? TEMP_FROM);
  localStorage.setItem('trace.tempNumber', String(n >= 9_999_999 ? TEMP_FROM : n + 1));
  return n;
}

const about = (path: string, body: Json) => /\/([A-Z][A-Z0-9]*-(?:[A-Z]+-)?\d+)/.exec(path)?.[1] ?? body?.ref ?? body?.title ?? '';

/** Makes a change: on the server, or here until it can go there. */
export async function write<T>(who: Who, asked: string, init: RequestInit, send: Send): Promise<T> {
  const method = init.method ?? 'POST';
  const path = await realPath(asked);
  const known = kindOf(method, path);
  if (!known || !who.account) {
    try {
      const answer = await send(path, init, who.workspace);
      here();
      return answer;
    } catch (err) {
      if (!(err instanceof Unreachable)) throw err;
      away();
      throw new Unreachable(tr('This needs a connection to Trace. Check whether it was saved once you are back.'));
    }
  }
  const text = typeof init.body === 'string' ? (await realPath(init.body)) : null;
  const change: Change = {
    key: uuid(), account: who.account, workspace: who.workspace, method, path, at: Date.now(), about: about(path, text && JSON.parse(text)),
    body: text ? JSON.parse(text) : null, ...(init.body instanceof Blob ? { file: init.body } : {}),
  };
  // Changes go in the order they were made, so one made now waits behind those already waiting.
  if (state.online && !waiting(who).length) {
    try {
      const answer = await send(path, { ...init, ...(text !== null ? { body: text } : {}), headers: { ...init.headers, 'idempotency-key': change.key } }, who.workspace);
      return answer;
    } catch (err) {
      if (!(err instanceof Unreachable)) throw err;
      away();
    }
  }
  return keep(who, change, known);
}

async function keep(who: Who, change: Change, { kind, m }: NonNullable<ReturnType<typeof kindOf>>): Promise<Json> {
  const s = await store();
  const c = await context(who);
  if (kind.makes) Object.assign(change, { tempNumber: nextTemp(), tempId: uuid() });
  if (change.path.endsWith('/items') || change.path.endsWith('/cases')) change.about = String(change.body?.title ?? '');
  if (kind.page) {
    const now = await fromHere(who, kind.page(m)).catch(() => rowOf(who, m[0], c));
    if (now) change.base = await baseOf(change, now, c);
  }
  // A page saved twice while offline is one change, on top of the version it started from.
  const page = /\/docs\/\d+$/.test(change.path) && change.method === 'PATCH';
  const before = page && waiting(who).filter((x) => x.path === change.path && x.method === 'PATCH').at(-1);
  if (before && !state.sending) await s.put('changes', { ...before, body: { ...before.body, ...change.body, baseVersion: before.body?.baseVersion ?? change.body?.baseVersion } });
  else await s.put('changes', change);
  await told();
  // Browsers may clear what a site keeps when space runs low, unless it asks. Changes nobody else has are worth asking for.
  void navigator.storage?.persist?.().catch(() => undefined);
  if (state.online) void sync();
  const answer = await (async () => kind.answer(change, m, (p) => fromHere(who, p), c))().catch(() => ({}));
  return answer ?? {};
}

/** A ticket's row in a list, when its page was never opened here. */
async function rowOf(who: Who, ref: string, c: Context): Promise<Json | undefined> {
  const project = ref.split('-')[0];
  for (const path of [`/projects/${project}/items?board=true`, `/projects/${project}/items?board=true&kanban=true`, `/projects/${project}/items`]) {
    const list = await kept(who, path);
    const row = list && (await show(path, list, waiting(who), c)).find((i: Json) => i.ref === ref);
    if (row) return row;
  }
  return undefined;
}

// ---- noticing the connection ----

let probe: ReturnType<typeof setTimeout> | undefined;
let wait = 0;

function away() {
  if (state.online) set({ online: false });
  if (!probe) again();
}
function again() {
  clearTimeout(probe);
  wait = Math.min(wait ? wait * 2 : 3000, 30_000);
  probe = setTimeout(() => void look(), wait);
}
/** Asks whether the server is there, with a small page that needs no sign-in. */
export async function look() {
  clearTimeout(probe);
  probe = undefined;
  try {
    const res = await fetch('/v1/auth/sso', { signal: AbortSignal.timeout(8000), cache: 'no-store' });
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error();
    here();
  } catch {
    away();
  }
}
function here() {
  clearTimeout(probe);
  probe = undefined;
  wait = 0;
  if (state.online) return;
  set({ online: true });
  if (state.changes.some((c) => !c.error && !c.clash)) void sync();
  else readers.forEach((fn) => fn({ renamed: [] }));
}

// ---- sending what waits ----

let sender: Send | null = null;

/** Someone signed in. Loads what waits from before, and starts sending it. `self` is the server's /me. */
export async function start(self: { account: { id: string } }, send: Send): Promise<void> {
  me = { account: self.account.id };
  sender = send;
  if (account() !== me.account) await forget(false);
  localStorage.setItem('trace.account', me.account);
  await (await store()).put('answers', { id: idOf({ ...me, workspace: '' }, '/me'), text: JSON.stringify(self), at: Date.now() });
  set({ signIn: false });
  await refresh();
  void sync();
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void look());
  window.addEventListener('offline', () => void look());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && !state.online && void look());
}

/** Sends what waits, oldest first. Only one tab does it at a time. */
export function sync(): Promise<void> {
  const run = () => (state.sending ? Promise.resolve() : sendAll());
  return navigator.locks ? (navigator.locks.request('trace-offline-sync', run) as Promise<unknown> as Promise<void>) : run();
}

async function sendAll() {
  if (!sender || !state.online) return;
  await refresh();
  if (!state.changes.some((c) => !c.error && !c.clash)) return;
  set({ sending: true });
  const renamed: News['renamed'] = [];
  let sent = 0;
  try {
    const s = await store();
    const stuck = new Set<number>();
    for (;;) {
      // Read again each time: a change made meanwhile joins, and names given on the way are filled in.
      const all = mine(await s.all('changes'));
      const next = all.find((c) => !c.error && !c.clash && !stuck.has(c.n!));
      if (!next) break;
      // What it is about was refused, so it can't go either until the person decides.
      const on = all.find((c) => c.n! < next.n! && c.tempNumber && mentions(next, c));
      if (on) {
        stuck.add(next.n!);
        continue;
      }
      const result = await sendOne(next);
      if (result === 'stop') break;
      if (result) renamed.push(...result);
      sent++;
    }
  } finally {
    set({ sending: false });
    await told();
    if (sent) {
      const news: News = { renamed };
      readers.forEach((fn) => fn(news));
      tabs?.postMessage(news);
    }
  }
}

const mentions = (c: Change, made: Change) => {
  const text = `${c.path} ${JSON.stringify(c.body ?? '')}`;
  return text.includes(String(made.tempNumber)) || text.includes(made.tempId!);
};

async function sendOne(change: Change): Promise<News['renamed'] | 'stop' | null> {
  const s = await store();
  const who = { account: change.account, workspace: change.workspace };
  const known = kindOf(change.method, change.path);
  try {
    if (known?.kind.page && change.base) {
      const c = await context(who);
      const now = await sender!(known.kind.page(known.m), { headers: { 'x-trace-quiet': '1' } }, change.workspace);
      const clash = await clashes(change, now, c);
      if (clash.length) {
        await s.put('changes', { ...change, clash });
        return null;
      }
    }
    const answer = await sender!(change.path, {
      method: change.method, body: change.file ?? (change.body ? JSON.stringify(change.body) : undefined),
      headers: { 'idempotency-key': change.key, ...(change.file ? { 'content-type': 'application/octet-stream' } : {}) },
    }, change.workspace);
    const names = change.tempNumber ? realNames(change, answer) : [];
    for (const r of names) await s.put('renamed', r);
    if (names.length) await rename(names);
    await s.remove('changes', change.n!);
    await told();
    return names;
  } catch (err) {
    if (err instanceof Unreachable) {
      away();
      return 'stop';
    }
    const { status = 0, body } = err as { status?: number; body?: Json };
    if (status === 401) {
      set({ signIn: true });
      return 'stop';
    }
    // The first try is still being saved, or the server asks to slow down: a little later.
    if (body?.inProgress || status === 429) {
      setTimeout(() => void sync(), 5000);
      return 'stop';
    }
    // Someone saved the wiki page meanwhile.
    if (status === 409 && typeof body?.version === 'number') {
      await s.put('changes', { ...change, clash: [{ field: 'page', mine: change.body?.title ?? '', theirs: tr(`version ${body.version} by ${body.updated_by}`) }] });
      return null;
    }
    await s.put('changes', { ...change, error: (err as Error).message });
    return null;
  }
}

/** The number and id the server gave something made here. */
function realNames(change: Change, answer: Json): News['renamed'] {
  const last = Array.isArray(answer) ? answer.at(-1) : answer;
  const number = last?.number ?? /-(\d+)$/.exec(last?.ref ?? '')?.[1];
  return [
    ...(number && /\/(items|cases|docs)$/.test(change.path) ? [{ from: String(change.tempNumber), to: String(number) }] : []),
    ...(last?.id ? [{ from: change.tempId!, to: String(last.id) }] : []),
  ];
}

/** Changes made to something new, before it had its real name, now go to it. */
async function rename(names: News['renamed']) {
  const s = await store();
  for (const c of await s.all('changes')) {
    const swap = (text: string) => names.reduce((t, r) => t.replaceAll(r.from, r.to), text);
    const next = { ...c, path: swap(c.path), about: swap(c.about), body: c.body && JSON.parse(swap(JSON.stringify(c.body))) };
    if (next.path !== c.path || JSON.stringify(next.body) !== JSON.stringify(c.body)) await s.put('changes', next);
  }
}

// ---- what the person decides ----

/** Tries a refused change again, or sends one over a teammate's. */
export async function keepMine(change: Change) {
  const { error: _e, clash, base: _b, ...rest } = change;
  const body = clash?.[0].field === 'page' ? Object.fromEntries(Object.entries(rest.body ?? {}).filter(([k]) => k !== 'baseVersion')) : rest.body;
  // The key was only used by a try that saved nothing.
  await (await store()).put('changes', { ...rest, body });
  await told();
  void sync();
}

/** Drops a change, and what was added to something only it would have made. */
export async function drop(change: Change) {
  const s = await store();
  for (const c of state.changes) if (c.n === change.n || (change.tempNumber && mentions(c, change))) await s.remove('changes', c.n!);
  await told();
  readers.forEach((fn) => fn({ renamed: [] }));
}

/** Keeps the teammate's value for the fields both changed, and sends the rest. */
export async function keepTheirs(change: Change) {
  const lost = new Set(change.clash?.map((x) => x.field));
  const body: Record<string, Json> = {};
  for (const [k, v] of Object.entries(change.body ?? {})) {
    if (k === 'fields') {
      const rest = Object.fromEntries(Object.entries(v as object).filter(([id]) => !lost.has(`fields.${id}`)));
      if (Object.keys(rest).length) body.fields = rest;
    } else if (!lost.has(k)) body[k] = v;
  }
  if (lost.has('page') || !Object.keys(body).filter((k) => k !== 'note').length) return drop(change);
  const { clash: _c, ...rest } = change;
  await (await store()).put('changes', { ...rest, body });
  await told();
  void sync();
}

/** Clears what this device keeps. Changes that wait go too when `all`; another account's are never touched. */
export async function forget(all: boolean) {
  const s = await store();
  await Promise.all([s.clear('answers'), s.clear('files'), s.clear('renamed')]);
  if (all) for (const c of mine(await s.all('changes'))) await s.remove('changes', c.n!);
  await told();
}

/** Lets go of what nobody opened for a month. */
export async function tidy(days = 30) {
  const s = await store();
  const old = Date.now() - days * 86_400_000;
  for (const id of await s.keys('answers')) {
    const a = await s.get('answers', id);
    if (a && a.at < old) await s.remove('answers', id);
  }
  for (const id of await s.keys('files')) {
    const f = await s.get('files', id);
    if (f && f.at < old) await s.remove('files', id);
  }
}

/** For tests. */
export const reset = () => {
  me = null;
  sender = null;
  clearTimeout(probe);
  probe = undefined;
  wait = 0;
  state = { online: true, changes: [], sending: false, signIn: false };
};

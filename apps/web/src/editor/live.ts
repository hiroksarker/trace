import { Editor, getSchema, type JSONContent } from '@tiptap/core';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { prosemirrorJSONToYDoc } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { pageExtensions } from './extensions';

/**
 * Live co-editing of a page: everyone in the editor works on one shared Yjs document, kept by the
 * API (Hocuspocus) as the page's live draft. Saving still makes a version, as before.
 */

/** The Yjs field the editor's document lives in. */
export const FIELD = 'default';
/** Sent by the API when the live draft was replaced by a save from outside the live editor. */
export const RESET_MESSAGE = 'reset';

/** Colours for other people's cursors, readable on white with white text. */
const COLORS = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#0891b2', '#dc2626', '#4d7c0f'];

export const colorFor = (id: string) => {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
};

export interface LiveUser {
  name: string;
  color: string;
}

/** What the page shares beside its text: the saved version it builds on, its title and icon. */
export interface LiveMeta {
  version?: number;
  title?: string;
  emoji?: string;
  /** Who saved last, shown to the others. */
  savedBy?: string;
}

export interface LiveSession {
  doc: Y.Doc;
  provider: HocuspocusProvider;
  meta: Y.Map<unknown>;
  user: LiveUser;
  destroy: () => void;
}

const toBase64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

let schema: ReturnType<typeof getSchema> | null = null;
const pageSchema = () => (schema ??= getSchema(pageExtensions()));

/**
 * A document as the editor holds it: every attribute filled in, and the editor's own fixes made
 * (table column widths, an empty last line). The live draft starts from this, and unsaved changes
 * are worked out against it, so opening a page never looks like an edit.
 */
export function normalize<T extends JSONContent | null | undefined>(content: T): T {
  if (!content) return content;
  const editor = new Editor({ element: document.createElement('div'), extensions: pageExtensions() });
  try {
    // Loaded as a change, as the live draft arrives, so the editor's fixes run just the same.
    editor.commands.setContent(content);
    return editor.getJSON() as T;
  } finally {
    editor.destroy();
  }
}

/** The first copy of a page's live draft, as the API stores it: its document and what it shares beside it. */
export function seedState(content: JSONContent, meta: LiveMeta): string {
  const doc = prosemirrorJSONToYDoc(pageSchema(), content, FIELD);
  const map = doc.getMap('meta');
  for (const [k, v] of Object.entries(meta)) if (v !== undefined) map.set(k, v);
  const state = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return toBase64(state);
}

/** The socket address for live editing, on the page's own origin (nginx or Vite pass it to the API). */
export const liveUrl = (origin = window.location.origin) => `${origin.replace(/^http/, 'ws')}/v1/collab`;

/**
 * Joins a page's live draft, starting it from `content` first if nobody has (the API keeps the
 * first one, so two people opening at once still share one draft). Resolves once the shared
 * document has arrived; rejects when live editing can't be reached, so the editor can carry on alone.
 */
export async function joinLive(opts: {
  pageId: string;
  token: string;
  user: LiveUser;
  start: () => Promise<unknown>;
  onReset: () => void;
  timeoutMs?: number;
}): Promise<LiveSession> {
  await opts.start();
  const doc = new Y.Doc();
  let reset = false;
  const fireReset = () => {
    if (reset) return;
    reset = true;
    opts.onReset();
  };
  let synced = false;
  const provider = new HocuspocusProvider({
    url: liveUrl(),
    name: opts.pageId,
    document: doc,
    token: opts.token,
    onStateless: ({ payload }) => payload === RESET_MESSAGE && fireReset(),
    // The draft went away (a save from elsewhere) between our start and joining, or after.
    onAuthenticationFailed: () => synced && fireReset(),
  });
  provider.setAwarenessField('user', opts.user);
  const destroy = () => {
    provider.destroy();
    doc.destroy();
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('live editing did not answer')), opts.timeoutMs ?? 8000);
      provider.on('synced', ({ state }: { state: boolean }) => {
        if (!state) return;
        clearTimeout(timer);
        resolve();
      });
      provider.on('authenticationFailed', ({ reason }: { reason: string }) => {
        clearTimeout(timer);
        reject(new Error(reason || 'live editing refused'));
      });
    });
  } catch (e) {
    destroy();
    throw e;
  }
  synced = true;
  return { doc, provider, meta: doc.getMap('meta'), user: opts.user, destroy };
}

/** The people in the page's live editor, this one first. */
export function livePeople(provider: HocuspocusProvider): { id: number; user: LiveUser; me: boolean }[] {
  const me = provider.awareness?.clientID;
  const seen = new Set<string>();
  const out: { id: number; user: LiveUser; me: boolean }[] = [];
  for (const [id, state] of provider.awareness?.getStates() ?? []) {
    const user = (state as { user?: LiveUser }).user;
    if (!user?.name) continue;
    // One person in two tabs shows once.
    const key = `${user.name}|${user.color}`;
    if (id !== me && seen.has(key)) continue;
    seen.add(key);
    out.push({ id, user, me: id === me });
  }
  return out.sort((a, b) => Number(b.me) - Number(a.me));
}

import { isIP } from 'node:net';
import { checkUrl, privateAddress, TargetError } from '../apps/target.js';

export type Row = Record<string, unknown>;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** Puts this Trace's ids in place of the other one's, wherever they are in the row: people, and rows that were already here. */
export const translate = (row: Row, ids: Map<string, string>): Row =>
  ids.size ? (JSON.parse(JSON.stringify(row).replace(UUID, (id) => ids.get(id) ?? id)) as Row) : row;

export const rowKey = (row: Row, key: string[]) => key.map((c) => String(row[c] ?? '')).join('|');

export const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Change by themselves with every edit, so a difference in them alone is nothing to tell anyone about. */
const QUIET = new Set(['updated_at', 'updated_by', 'version', 'content', 'rank', 'position']);

export interface Merged {
  /** The columns to change here. */
  set: Row;
  /** Columns that were changed here since the last copy, and differ from what came now. */
  kept: string[];
  /** What to compare with next time. */
  snapshot: Row;
}

/**
 * Brings a row up to date without losing what someone changed here: a column that still is as the last copy
 * left it takes the new value, and one that isn't stays.
 */
export function merge(columns: string[], now: Row, last: Row, incoming: Row, together: string[] = []): Merged {
  const out: Merged = { set: {}, kept: [], snapshot: { ...last } };
  const changedHere = (c: string) => !same(now[c], last[c]);
  const groupStays = together.some((c) => c !== 'updated_by' && changedHere(c));
  for (const c of columns) {
    const stays = together.includes(c) ? groupStays : changedHere(c);
    if (same(now[c], incoming[c])) out.snapshot[c] = incoming[c];
    else if (!stays) out.set[c] = incoming[c];
    else if (!QUIET.has(c) && !same(incoming[c], last[c])) out.kept.push(c);
  }
  return out;
}

/** An address that runs a script when someone clicks it. */
export const unsafeUrl = (v: unknown) => typeof v === 'string' && /^[\s\u0000-\u001f]*(javascript|data|vbscript):/i.test(v);

/**
 * The address of the other Trace, as an admin typed it. It must be public and https, except where this Trace
 * is one person's own (its Mac app), which may also reach a Trace on the same computer or network.
 */
export function traceAddress(raw: string, ownComputer = process.env.TRACE_COPY_PRIVATE === 'true'): URL {
  const text = raw.trim();
  if (!ownComputer) return checkUrl(text, []);
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new TargetError('enter the full address, starting with https://');
  }
  if (url.username || url.password) throw new TargetError('leave the user name and password out of the address');
  if (url.protocol === 'https:') return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const near = isIP(host) ? privateAddress(host) : host === 'localhost' || host.endsWith('.local') || !host.includes('.');
  // The token would travel in the open.
  if (url.protocol !== 'http:' || !near) throw new TargetError('the address must start with https://');
  return url;
}

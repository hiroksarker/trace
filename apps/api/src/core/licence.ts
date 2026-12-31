import { createPublicKey, type KeyObject, verify } from 'node:crypto';
import type { Queryable } from '../db/db.service.js';

/** The public halves of the keys that sign licences, separated by commas. Only a hosted (cloud) Trace sets them. */
const setting = () => (process.env.TRACE_LICENCE_PUBLIC_KEY ?? '').trim();

/** Whether this Trace sells licences. One you host yourself doesn't, so everything in it stays open, online or not. */
export const sells = (): boolean => setting() !== '';

let read: { from: string; keys: KeyObject[] } | null = null;
/** The keys a licence may be signed with. Throws when one is not a key, so a slip in the setting never opens or locks in silence. */
export function signingKeys(from = setting()): KeyObject[] {
  if (read?.from === from) return read.keys;
  const keys = from.split(',').map((k) => k.trim()).filter(Boolean).map((k) => {
    try {
      const key = createPublicKey({ key: Buffer.from(k, 'base64'), format: 'der', type: 'spki' });
      if (key.asymmetricKeyType === 'ed25519' || key.asymmetricKeyDetails?.namedCurve === 'prime256v1') return key;
    } catch {
      // Said below.
    }
    throw new Error('TRACE_LICENCE_PUBLIC_KEY is not a key from scripts/licence.mjs keygen; copy the whole of it');
  });
  if (!keys.length && from) throw new Error('TRACE_LICENCE_PUBLIC_KEY has no key in it');
  read = { from, keys };
  return keys;
}

/** What a licence key says. `scripts/licence.mjs` makes them. */
export interface Licence {
  /** The workspace it is for. It opens no other. */
  workspace: string;
  /** Who bought it. */
  holder: string;
  /** Its last moment, as an ISO time. */
  until: string;
}

/** A Mac's Secure Enclave signs with P-256, a key in a file with Ed25519. */
const signed = (body: string, signature: Buffer, key: KeyObject) =>
  key.asymmetricKeyType === 'ed25519' ? verify(null, Buffer.from(body), key, signature) : verify('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }, signature);

/** Reads a key: `trace1.<what it says>.<signature>`, both base64url. Throws, with words for the person who pasted it, when it isn't a good one. */
export function readLicence(text: string, workspaceId: string, now = new Date(), keys = signingKeys()): Licence {
  const [kind, body, signature, ...rest] = text.replace(/\s+/g, '').split('.');
  if (kind !== 'trace1' || !body || !signature || rest.length) throw new Error('this is not a Trace licence key; copy all of it, from "trace1." to the end');
  if (!keys.some((k) => signed(body, Buffer.from(signature, 'base64url'), k))) throw new Error('this licence key was changed or is not complete; copy it again');
  const licence = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Licence;
  if (licence.workspace !== workspaceId) throw new Error('this licence key is for another workspace');
  if (!(new Date(licence.until) > now)) throw new Error(`this licence key ended on ${licence.until.slice(0, 10)}`);
  return licence;
}

export interface Plan {
  /** Whether this Trace has paid features at all. */
  sells: boolean;
  /** Paid features work: in the free month, or with a licence. */
  open: boolean;
  trialEndsAt: Date | null;
  licenceUntil: Date | null;
  /** The later of the two. */
  until: Date | null;
}

/** Paid features work while the free month or the licence lasts, whichever ends later. */
export function openUntil(trialEndsAt: Date | null, licenceUntil: Date | null): Date | null {
  if (!trialEndsAt || !licenceUntil) return trialEndsAt ?? licenceUntil;
  return trialEndsAt > licenceUntil ? trialEndsAt : licenceUntil;
}

/**
 * Starts a workspace's free month, once. Someone who owns another workspace has had theirs, so a new workspace ends
 * with it instead of starting a new month.
 */
export async function startTrial(db: Queryable, workspaceId: string): Promise<void> {
  if (!sells()) return;
  await db.query(
    `UPDATE workspaces SET trial_ends_at = coalesce(
       (SELECT min(o.trial_ends_at) FROM users mine JOIN users theirs ON theirs.account_id = mine.account_id AND theirs.workspace_id <> $1 AND theirs.role = 'owner'
          JOIN workspaces o ON o.id = theirs.workspace_id
        WHERE mine.workspace_id = $1 AND mine.role = 'owner'),
       now() + interval '1 month')
     WHERE id = $1 AND trial_ends_at IS NULL`,
    [workspaceId],
  );
}

/** What a workspace may use now. The first time anyone asks, its free month starts. */
export async function planOf(db: Queryable, workspaceId: string): Promise<Plan> {
  if (!sells()) return { sells: false, open: true, trialEndsAt: null, licenceUntil: null, until: null };
  const find = async () =>
    (await db.query<{ trial_ends_at: Date | null; licence: string | null }>(
      'SELECT trial_ends_at, licence FROM workspaces WHERE id = $1', [workspaceId],
    )).rows[0];
  let row = await find();
  if (row && !row.trial_ends_at) {
    await startTrial(db, workspaceId);
    row = await find();
  }
  const trialEndsAt = row?.trial_ends_at ?? null;
  let licenceUntil: Date | null = null;
  if (row?.licence) {
    // The key itself decides, each time: a date written into the database opens nothing. An ended one still says when it ended.
    try {
      licenceUntil = new Date(readLicence(row.licence, workspaceId, new Date(0)).until);
    } catch {
      licenceUntil = null;
    }
  }
  const until = openUntil(trialEndsAt, licenceUntil);
  return { sells: true, open: !!until && until > new Date(), trialEndsAt, licenceUntil, until };
}

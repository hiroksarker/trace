import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import type { Queryable } from '../db/db.service.js';

/** The public half of the key that signs licences. Only a hosted (cloud) Trace sets it. */
const signingKey = () => process.env.TRACE_LICENCE_PUBLIC_KEY ?? '';

/** Whether this Trace sells licences. One you host yourself doesn't, so everything in it stays open, online or not. */
export const sells = (): boolean => signingKey() !== '';

/** What a licence key says. `scripts/licence.mjs` makes them. */
export interface Licence {
  /** The workspace it is for. It opens no other. */
  workspace: string;
  /** Who bought it. */
  holder: string;
  /** Its last moment, as an ISO time. */
  until: string;
}

/** Reads a key: `trace1.<what it says>.<signature>`, both base64url. Throws, with words for the person who pasted it, when it isn't a good one. */
export function readLicence(text: string, workspaceId: string, now = new Date(), key: string | KeyObject = signingKey()): Licence {
  const [kind, body, signature, ...rest] = text.replace(/\s+/g, '').split('.');
  if (kind !== 'trace1' || !body || !signature || rest.length) throw new Error('this is not a Trace licence key; copy all of it, from "trace1." to the end');
  const publicKey = typeof key === 'string' ? createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' }) : key;
  if (!verify(null, Buffer.from(body), publicKey, Buffer.from(signature, 'base64url'))) {
    throw new Error('this licence key was changed or is not complete; copy it again');
  }
  const licence = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Licence;
  if (licence.workspace !== workspaceId) throw new Error('this licence key is for another workspace');
  const until = new Date(licence.until);
  if (!(until > now)) throw new Error(`this licence key ended on ${licence.until.slice(0, 10)}`);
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

/** What a workspace may use now. The first time anyone asks, its free month starts. */
export async function planOf(db: Queryable, workspaceId: string): Promise<Plan> {
  if (!sells()) return { sells: false, open: true, trialEndsAt: null, licenceUntil: null, until: null };
  const read = async () =>
    (await db.query<{ trial_ends_at: Date | null; licence_until: Date | null }>('SELECT trial_ends_at, licence_until FROM workspaces WHERE id = $1', [workspaceId])).rows[0];
  let row = await read();
  if (row && !row.trial_ends_at) {
    await db.query(`UPDATE workspaces SET trial_ends_at = now() + interval '1 month' WHERE id = $1 AND trial_ends_at IS NULL`, [workspaceId]);
    row = await read();
  }
  const trialEndsAt = row?.trial_ends_at ?? null;
  const licenceUntil = row?.licence_until ?? null;
  const until = openUntil(trialEndsAt, licenceUntil);
  return { sells: true, open: !!until && until > new Date(), trialEndsAt, licenceUntil, until };
}

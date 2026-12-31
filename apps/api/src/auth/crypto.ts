import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
const PARAMS = { N: 16384, r: 8, p: 1 };
const KEY_LEN = 64;
/** Checked in place of a missing password, so the answer takes as long. Made anew at each start, and never accepted. */
const NOBODY = ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, randomBytes(16).toString('base64'), randomBytes(KEY_LEN).toString('base64')].join('$');

/** Hashes a password as `scrypt$N$r$p$salt$hash` (base64 parts). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LEN, PARAMS);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

/** Whether this is the password. Never true without a stored one: an account that has none can't be opened with one. */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const [scheme, N, r, p, salt, hash] = (stored || NOBODY).split('$');
  if (scheme !== 'scrypt' || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  // A short hash is one that many passwords match.
  if (expected.length !== KEY_LEN) return false;
  const actual = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p),
  });
  return timingSafeEqual(actual, expected) && !!stored;
}

/** A new bearer token: `trc_` plus 32 random bytes. Shown once, stored only as a hash. */
export function newToken(): string {
  return `trc_${randomBytes(32).toString('base64url')}`;
}

/** SHA-256 hex of a token; the Go services compute the same hash. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

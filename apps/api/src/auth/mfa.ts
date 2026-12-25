import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Codes from an authenticator app (TOTP, RFC 6238: SHA-1, 6 digits, 30 seconds, which every app supports). */

const STEP_SECONDS = 30;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const RECOVERY_CODES = 10;

export function toBase32(bytes: Buffer): string {
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  return (bits.match(/.{1,5}/g) ?? []).map((x) => LETTERS[parseInt(x.padEnd(5, '0'), 2)]).join('');
}

export function fromBase32(text: string): Buffer {
  const bits = [...text].map((c) => LETTERS.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((x) => parseInt(x, 2)));
}

export const newSecret = () => toBase32(randomBytes(20));

export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);

export function codeFor(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const at = mac[mac.length - 1] & 0xf;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The step a code belongs to, or null. One step early or late is fine, for clocks that differ; one used before is not. */
export function stepOf(secret: string, code: string, lastStep: number, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const given = Buffer.from(code);
  for (const step of [0, -1, 1].map((d) => stepAt(now) + d)) {
    if (step > lastStep && timingSafeEqual(Buffer.from(codeFor(secret, step)), given)) return step;
  }
  return null;
}

/** What the QR code says, for the app to read. */
export const appLink = (secret: string, email: string) =>
  `otpauth://totp/${encodeURIComponent(`Trace:${email}`)}?secret=${secret}&issuer=Trace`;

/** One-time codes for when the phone is lost, such as `k7mq2-x9rtd`. */
export const newRecoveryCodes = () =>
  Array.from({ length: RECOVERY_CODES }, () => {
    const c = toBase32(randomBytes(7)).slice(0, 10).toLowerCase();
    return `${c.slice(0, 5)}-${c.slice(5)}`;
  });

/** As people type them: spaces, dashes and capitals don't matter. */
export const plainCode = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, '');
/** They have 50 random bits, so a plain hash is enough. */
export const hashRecovery = (code: string) => createHash('sha256').update(plainCode(code)).digest('hex');

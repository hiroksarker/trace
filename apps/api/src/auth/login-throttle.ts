import { HttpException, Injectable } from '@nestjs/common';

/** How many failed attempts a key may gather in the window before it is refused. */
const MAX_FAILURES = Math.max(1, Number(process.env.AUTH_LOGIN_MAX_ATTEMPTS) || 10);
/** The window, in milliseconds. Failures older than this no longer count. */
const WINDOW_MS = Math.max(1000, Number(process.env.AUTH_LOGIN_WINDOW_MS) || 15 * 60 * 1000);

/**
 * Slows password guessing against the login route. Failures are counted per
 * caller address and email over a rolling window, in this process's memory; a
 * key with too many recent failures is refused with 429 before the password is
 * even checked. A success clears the key. This is a first layer in front of the
 * API itself; it does not replace a proxy or WAF limit, and each API instance
 * keeps its own count.
 */
@Injectable()
export class LoginThrottle {
  private readonly failures = new Map<string, number[]>();

  private recent(key: string, now: number): number[] {
    const times = (this.failures.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
    if (times.length) this.failures.set(key, times);
    else this.failures.delete(key);
    return times;
  }

  /** Refuses the attempt when the key has already failed too often. Call before checking the password. */
  check(ip: string | undefined, email: string): void {
    const key = this.keyFor(ip, email);
    const now = Date.now();
    const times = this.recent(key, now);
    if (times.length >= MAX_FAILURES) {
      const retryMs = WINDOW_MS - (now - times[0]);
      throw new HttpException(
        `too many sign-in attempts; wait about ${Math.ceil(retryMs / 60000)} minute(s) and try again`,
        429,
      );
    }
  }

  /** Records a failed attempt. */
  fail(ip: string | undefined, email: string): void {
    const key = this.keyFor(ip, email);
    const now = Date.now();
    const times = this.recent(key, now);
    times.push(now);
    this.failures.set(key, times);
  }

  /** Forgets a key after a successful sign-in. */
  clear(ip: string | undefined, email: string): void {
    this.failures.delete(this.keyFor(ip, email));
  }

  private keyFor(ip: string | undefined, email: string): string {
    return `${ip ?? ''}|${email.trim().toLowerCase()}`;
  }
}

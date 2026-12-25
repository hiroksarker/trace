import {
  BadRequestException, type CallHandler, ConflictException, type ExecutionContext, Injectable, type NestInterceptor,
} from '@nestjs/common';
import { from, lastValueFrom, type Observable } from 'rxjs';
import type { AuthedRequest } from '../auth/auth.guard.js';
import type { Queryable } from '../db/db.service.js';
import { DbService } from '../db/db.service.js';

/** How long a change can take before a repeat may take over, in case the server stopped in the middle. */
const STUCK_SECONDS = 60;
/** How long a device may stay away and still repeat a change safely. */
const KEEP_DAYS = 60;
/** Bigger answers aren't kept; the repeat gets an empty one, and the device reads what it needs again. */
const MAX_ANSWER = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Runs `change` unless this account already made it under this key; then it returns the answer from that time. */
export async function once<T>(db: Queryable, accountId: string, key: string, change: () => Promise<T>): Promise<T> {
  const mine = await db.query(
    `INSERT INTO request_keys AS k (account_id, key) VALUES ($1, $2)
     ON CONFLICT (account_id, key) DO UPDATE SET created_at = now()
       WHERE NOT k.done AND k.created_at < now() - make_interval(secs => $3)
     RETURNING key`,
    [accountId, key, STUCK_SECONDS],
  );
  if (!mine.rowCount) {
    const { rows: [before] } = await db.query('SELECT done, answer FROM request_keys WHERE account_id = $1 AND key = $2', [accountId, key]);
    if (before?.done) return (before.answer ?? {}) as T;
    throw new ConflictException({ message: 'this change is being saved already; try again in a moment', inProgress: true });
  }
  let answer: T;
  try {
    answer = await change();
  } catch (err) {
    // Nothing was saved, so the same change may be tried again.
    await db.query('DELETE FROM request_keys WHERE account_id = $1 AND key = $2', [accountId, key]);
    throw err;
  }
  const text = JSON.stringify(answer ?? null);
  await db.query('UPDATE request_keys SET done = true, answer = $3 WHERE account_id = $1 AND key = $2', [
    accountId, key, text.length <= MAX_ANSWER ? text : null,
  ]);
  if (Math.random() < 0.01) await db.query('DELETE FROM request_keys WHERE created_at < now() - make_interval(days => $1)', [KEEP_DAYS]);
  return answer;
}

/** Changes sent with an `idempotency-key` header happen once, however often they arrive. */
@Injectable()
export class OnceInterceptor implements NestInterceptor {
  constructor(private readonly db: DbService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const key = req.method === 'GET' ? undefined : req.headers['idempotency-key'];
    const account = req.auth?.principal.accountId;
    if (!key || !account) return next.handle();
    if (typeof key !== 'string' || !UUID.test(key)) throw new BadRequestException('idempotency-key must be a UUID');
    return from(once(this.db, account, key, () => lastValueFrom(next.handle(), { defaultValue: undefined })));
  }
}

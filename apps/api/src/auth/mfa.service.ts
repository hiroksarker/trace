import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import { SecretBox } from '../common/secret-box.js';
import { AuditService } from '../audit/audit.service.js';
import { DbService, type Queryable } from '../db/db.service.js';
import type { Membership, Principal } from './auth.guard.js';
import { verifyPassword } from './crypto.js';
import { appLink, hashRecovery, newRecoveryCodes, newSecret, stepOf } from './mfa.js';
import { isSso } from './sso.js';

/** After this many wrong codes in a row, none is accepted for a while. Only someone with the password gets this far. */
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

type Checked = 'ok' | 'recovery' | 'wrong' | 'locked';

/** Two-step sign-in: the password, then a code from an app on the person's phone. */
@Injectable()
export class MfaService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  /** The second step of a password sign-in. Throws unless the account has none, or the code is right. */
  async require(accountId: string, email: string, code: string | undefined) {
    const { rows } = await this.db.query('SELECT 1 FROM account_mfa WHERE account_id = $1 AND on_at IS NOT NULL', [accountId]);
    if (!rows[0]) return;
    if (!code?.trim()) throw new UnauthorizedException({ statusCode: 401, message: 'enter the code from your authenticator app', needsCode: true });
    await this.use(accountId, email, code);
  }

  private async use(accountId: string, email: string, code: string) {
    const result = await this.db.tx((tx) => this.check(tx, accountId, code));
    if (result === 'locked') {
      throw new HttpException({ statusCode: 429, message: `too many wrong codes; wait ${LOCK_MINUTES} minutes and try again`, needsCode: true }, 429);
    }
    if (result === 'wrong') {
      await this.audit.record({ accountId, actor: email, action: 'auth.mfa_failed' });
      throw new UnauthorizedException({ statusCode: 401, message: 'that code is wrong or was used already; try the next one', needsCode: true });
    }
    if (result === 'recovery') await this.audit.record({ accountId, actor: email, action: 'auth.mfa_recovery_used' });
  }

  /** Commits whatever it finds, so wrong tries count; the row's lock lets a code through once. */
  private async check(tx: Queryable, accountId: string, code: string): Promise<Checked> {
    const { rows } = await tx.query(
      'SELECT secret, last_step, recovery, failures, locked_until > now() AS locked FROM account_mfa WHERE account_id = $1 FOR UPDATE', [accountId],
    );
    const m = rows[0];
    if (!m) return 'wrong';
    if (m.locked) return 'locked';
    const digits = code.replace(/\s/g, '');
    const step = /^\d{6}$/.test(digits) ? stepOf(this.open(m.secret), digits, Number(m.last_step)) : null;
    if (step !== null) {
      await tx.query('UPDATE account_mfa SET last_step = $2, failures = 0, locked_until = NULL WHERE account_id = $1', [accountId, step]);
      return 'ok';
    }
    const hash = hashRecovery(code);
    if (m.recovery.includes(hash)) {
      await tx.query('UPDATE account_mfa SET recovery = array_remove(recovery, $2), failures = 0, locked_until = NULL WHERE account_id = $1', [accountId, hash]);
      return 'recovery';
    }
    await tx.query(
      `UPDATE account_mfa SET failures = CASE WHEN failures + 1 >= $2 THEN 0 ELSE failures + 1 END,
         locked_until = CASE WHEN failures + 1 >= $2 THEN now() + make_interval(mins => $3) END WHERE account_id = $1`,
      [accountId, MAX_FAILURES, LOCK_MINUTES],
    );
    return 'wrong';
  }

  private box() {
    const box = SecretBox.fromEnv();
    if (!box) throw new BadRequestException('two-step sign-in needs TRACE_SECRET_KEY set on the server');
    return box;
  }

  private open(sealed: string) {
    try {
      return this.box().open(sealed);
    } catch {
      throw new BadRequestException("the server can't read your authenticator's secret, because its TRACE_SECRET_KEY changed; use a recovery code");
    }
  }

  private session(me: Principal) {
    if (me.kind !== 'session') throw new ForbiddenException('sign in to change two-step sign-in; a token cannot');
  }

  private async password(me: Principal, password: string) {
    const { rows } = await this.db.query('SELECT password_hash FROM accounts WHERE id = $1', [me.accountId]);
    if (!rows[0].password_hash) throw new BadRequestException('you sign in without a password, through a provider that has a second step of its own');
    if (!(await verifyPassword(password, rows[0].password_hash))) throw new BadRequestException('the password is wrong');
  }

  async status(me: Principal) {
    const { rows } = await this.db.query('SELECT on_at, cardinality(recovery) AS left FROM account_mfa WHERE account_id = $1 AND on_at IS NOT NULL', [me.accountId]);
    return { available: !!process.env.TRACE_SECRET_KEY, on: !!rows[0], since: rows[0]?.on_at ?? null, recoveryLeft: rows[0]?.left ?? 0 };
  }

  /** A new secret for the app. Nothing changes until `confirm` gets a right code. */
  async start(me: Principal, password: string) {
    this.session(me);
    const box = this.box();
    await this.password(me, password);
    const secret = newSecret();
    const { rowCount } = await this.db.query(
      `INSERT INTO account_mfa (account_id, secret) VALUES ($1, $2)
       ON CONFLICT (account_id) DO UPDATE SET secret = EXCLUDED.secret, last_step = 0 WHERE account_mfa.on_at IS NULL`,
      [me.accountId, box.seal(secret)],
    );
    if (!rowCount) throw new ConflictException('two-step sign-in is on already; turn it off first to change phones');
    return { secret, link: appLink(secret, me.email) };
  }

  /** Turns it on with the first right code. Every other session ends, as it had only a password. */
  async confirm(me: Principal, code: string) {
    this.session(me);
    const { rows } = await this.db.query('SELECT on_at FROM account_mfa WHERE account_id = $1', [me.accountId]);
    if (!rows[0]) throw new BadRequestException('start again to get a new QR code');
    if (rows[0].on_at) throw new ConflictException('two-step sign-in is on already');
    await this.right(me, code);
    const codes = newRecoveryCodes();
    await this.db.tx(async (tx) => {
      await tx.query('UPDATE account_mfa SET on_at = now(), recovery = $2 WHERE account_id = $1', [me.accountId, codes.map(hashRecovery)]);
      await tx.query(`UPDATE tokens SET revoked_at = now() WHERE account_id = $1 AND kind = 'session' AND revoked_at IS NULL AND id <> $2`, [me.accountId, me.tokenId]);
      await this.audit.record({ action: 'auth.mfa_on' }, tx);
    });
    return { recoveryCodes: codes };
  }

  /** A code from someone already signed in. A wrong one is a 400: a 401 would sign them out. */
  private async right(me: Principal, code: string) {
    try {
      await this.use(me.accountId, me.email, code);
    } catch (e) {
      if (e instanceof UnauthorizedException) throw new BadRequestException((e.getResponse() as { message: string }).message);
      throw e;
    }
  }

  private async mustBeOn(me: Principal) {
    this.session(me);
    if (!(await this.status(me)).on) throw new BadRequestException('two-step sign-in is off');
  }

  async renew(me: Principal, code: string) {
    await this.mustBeOn(me);
    await this.right(me, code);
    const codes = newRecoveryCodes();
    await this.db.query('UPDATE account_mfa SET recovery = $2 WHERE account_id = $1', [me.accountId, codes.map(hashRecovery)]);
    await this.audit.record({ action: 'auth.mfa_codes_renewed' });
    return { recoveryCodes: codes };
  }

  async off(me: Principal, password: string, code: string) {
    await this.mustBeOn(me);
    await this.password(me, password);
    await this.right(me, code);
    await this.db.query('DELETE FROM account_mfa WHERE account_id = $1', [me.accountId]);
    await this.audit.record({ action: 'auth.mfa_off' });
    return { ok: true };
  }

  /** An owner turns the requirement on or off for the workspace. */
  async setRequired(ws: Membership, me: Principal, required: boolean) {
    if (required && !process.env.TRACE_SECRET_KEY) this.box();
    if (required && !isSso(me.authMethod) && !(await this.status(me)).on) {
      throw new ForbiddenException('turn on two-step sign-in for yourself first, so this does not lock you out');
    }
    await this.db.query('UPDATE workspaces SET mfa_required = $2 WHERE id = $1', [ws.workspaceId, required]);
    await this.audit.record({ workspaceId: ws.workspaceId, action: 'workspace.mfa_required_changed', details: { required } });
    return { mfaRequired: required };
  }
}

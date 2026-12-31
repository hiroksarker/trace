import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, UnauthorizedException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/auth.guard.js';
import { AuthService, issueToken, SESSION_DAYS } from '../auth/auth.service.js';
import { hashPassword, hashToken, newToken } from '../auth/crypto.js';
import { mailOn, queueEmail } from '../auth/emails.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { approvedEmail, askedEmail, haveAccountEmail, refusedEmail, verifyEmail } from './emails.js';
import { signupMode } from '../auth/signup-mode.js';
import type { AskAccessDto, FinishDto } from './signup.controller.js';

/** A stranger types the address, so one inbox gets few emails, and the whole server sends no flood. */
const EVERY_MINUTES = 2;
const A_DAY = 5;
const SERVER_AN_HOUR = 100;
const DEAD_LINK = 'this link is invalid, was used already or has expired; sign up again for a new one';
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);

/** Sign-up where the server's owner approves each account: prove the email, ask, wait for a yes. */
@Injectable()
export class SignupService {
  private readonly log = new Logger('Signup');

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  private needApprovalMode() {
    if (signupMode() !== 'approval') throw new ForbiddenException('this server takes no sign-up requests');
  }

  async register(typed: string) {
    this.needApprovalMode();
    if (!mailOn()) throw new BadRequestException('this server does not send email yet, so it cannot take sign-ups');
    const { rows } = await this.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM signups WHERE created_at > now() - interval '1 hour'`);
    if (rows[0]!.n >= SERVER_AN_HOUR) throw new HttpException('many people are signing up right now; try again in an hour', 429);
    // Not waited for, so the time taken doesn't say whether the email has an account.
    this.sendLink(typed.toLowerCase()).catch((err) => this.log.error(`sign-up email: ${err}`));
    return { ok: true };
  }

  private async sendLink(email: string) {
    await this.db.tx(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`trace:signup:${email}`]);
      await tx.query(`DELETE FROM signups WHERE created_at < now() - interval '7 days'`);
      const { rows: sent } = await tx.query(
        `SELECT count(*) FILTER (WHERE created_at > now() - make_interval(mins => $2))::int AS recent, count(*)::int AS today
         FROM signups WHERE email = $1 AND created_at > now() - interval '1 day'`,
        [email, EVERY_MINUTES],
      );
      if (sent[0].recent || sent[0].today >= A_DAY) return;
      const has = !!(await tx.query('SELECT 1 FROM accounts WHERE email = $1', [email])).rowCount;
      const token = newToken();
      const until = inDays(1);
      // With an account, the row only counts the email; its link is used up from the start.
      await tx.query('INSERT INTO signups (email, token_hash, expires_at, used_at) VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END)', [
        email, hashToken(token), until, has,
      ]);
      await queueEmail(tx, email, has ? haveAccountEmail() : verifyEmail(token), until);
    });
  }

  async link(token: string) {
    this.needApprovalMode();
    const { rows } = await this.db.query('SELECT email FROM signups WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()', [hashToken(token)]);
    if (!rows[0]) throw new UnauthorizedException(DEAD_LINK);
    return { email: rows[0].email as string };
  }

  async finish(dto: FinishDto) {
    this.needApprovalMode();
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        'UPDATE signups SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING email',
        [hashToken(dto.token)],
      );
      if (!rows[0]) throw new UnauthorizedException(DEAD_LINK);
      const email: string = rows[0].email;
      const { rows: acc } = await tx.query(
        `INSERT INTO accounts (email, name, password_hash, email_proved_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (email) DO NOTHING RETURNING id, email, name`,
        [email, dto.name, await hashPassword(dto.password)],
      );
      if (!acc[0]) throw new ConflictException('an account with this email exists; sign in instead');
      await tx.query('UPDATE signups SET used_at = now() WHERE email = $1 AND used_at IS NULL', [email]);
      await this.audit.record({ accountId: acc[0].id, actor: email, action: 'auth.signup', details: { method: 'approval' } }, tx);
      await this.save(tx, acc[0], dto);
      const session = await issueToken(tx, { accountId: acc[0].id, kind: 'session', name: 'web', days: SESSION_DAYS, authMethod: 'password' });
      return { token: session.token, expiresAt: session.expires_at };
    });
  }

  async ask(me: Principal, dto: AskAccessDto) {
    this.needApprovalMode();
    if (me.kind !== 'session') throw new ForbiddenException('sign in to ask for access; a token cannot');
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, email, name, email_proved_at IS NOT NULL AS proved,
                EXISTS (SELECT 1 FROM users u WHERE u.account_id = accounts.id AND u.deactivated_at IS NULL) AS member
         FROM accounts WHERE id = $1 FOR UPDATE`,
        [me.accountId],
      );
      if (rows[0].member) throw new BadRequestException('you are in a workspace already');
      if (!rows[0].proved) throw new ForbiddenException('show that this email is yours first: set a new password with Forgot your password on the sign-in page');
      await this.save(tx, rows[0], dto);
    });
    return this.mine(me);
  }

  /** Keeps the request, and tells whoever decides. */
  private async save(tx: Queryable, account: { id: string; email: string; name: string }, dto: AskAccessDto) {
    const { rowCount } = await tx.query(
      'INSERT INTO access_requests (account_id, workspace_name, note) VALUES ($1, $2, $3) ON CONFLICT (account_id) DO NOTHING',
      [account.id, dto.workspaceName, dto.note ?? ''],
    );
    if (!rowCount) throw new ConflictException('you asked already');
    await this.audit.record({ accountId: account.id, actor: account.email, action: 'access.requested', target: dto.workspaceName }, tx);
    const owner = await this.owner(tx);
    if (mailOn() && owner) await queueEmail(tx, owner.email, askedEmail(account, dto.workspaceName, dto.note ?? ''), inDays(7));
  }

  /** The server's owner is its first account, made when Trace was installed. */
  private async owner(db: Queryable): Promise<{ id: string; email: string } | undefined> {
    return (await db.query('SELECT id, email FROM accounts ORDER BY created_at, id LIMIT 1')).rows[0];
  }

  /** Only signed in as themselves: a token for a script can't let people in. */
  private async decides(me: Principal): Promise<boolean> {
    return signupMode() === 'approval' && me.kind === 'session' && (await this.owner(this.db))?.id === me.accountId;
  }

  async mine(me: Principal) {
    const { rows } = await this.db.query(
      'SELECT workspace_name AS "workspaceName", status, created_at AS "createdAt" FROM access_requests WHERE account_id = $1',
      [me.accountId],
    );
    const decides = await this.decides(me);
    const waiting = decides ? (await this.db.query(`SELECT count(*)::int AS n FROM access_requests WHERE status = 'waiting'`)).rows[0].n : 0;
    return { asks: signupMode() === 'approval', decides, waiting: waiting as number, request: rows[0] ?? null };
  }

  private async needOwner(me: Principal) {
    if (!(await this.decides(me))) throw new ForbiddenException('only the owner of this server decides who gets in');
  }

  async list(me: Principal) {
    await this.needOwner(me);
    const { rows } = await this.db.query(
      `SELECT r.account_id AS "accountId", a.email, a.name, r.workspace_name AS "workspaceName", r.note, r.status,
              r.created_at AS "createdAt", r.decided_at AS "decidedAt"
       FROM access_requests r JOIN accounts a ON a.id = r.account_id
       ORDER BY r.status <> 'waiting', CASE WHEN r.status = 'waiting' THEN r.created_at END, r.decided_at DESC LIMIT 500`,
    );
    return rows;
  }

  /** A refused person can still be approved later; an approved one is managed like any member. */
  async decide(me: Principal, accountId: string, yes: boolean) {
    await this.needOwner(me);
    await this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT a.id, a.email, a.name, r.workspace_name, r.status FROM access_requests r JOIN accounts a ON a.id = r.account_id
         WHERE r.account_id = $1 FOR UPDATE OF r`,
        [accountId],
      );
      const who = rows[0];
      if (!who) throw new NotFoundException('request not found');
      if (who.status === 'approved' || (who.status === 'refused' && !yes)) throw new ConflictException(`this request was ${who.status} already`);
      await tx.query('UPDATE access_requests SET status = $2, decided_at = now(), decided_by = $3 WHERE account_id = $1', [
        accountId, yes ? 'approved' : 'refused', me.accountId,
      ]);
      if (yes) {
        const ws = await this.auth.addWorkspace(tx, who, who.workspace_name);
        await this.audit.record({ workspaceId: ws.id, action: 'workspace.created', target: ws.name, details: { owner: who.email } }, tx);
      }
      await this.audit.record({ action: yes ? 'access.approved' : 'access.refused', target: who.email }, tx);
      if (mailOn()) await queueEmail(tx, who.email, yes ? approvedEmail(who.name, who.workspace_name) : refusedEmail(who.name), inDays(7));
    });
    return this.list(me);
  }
}

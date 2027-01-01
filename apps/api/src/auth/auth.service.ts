import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { signupMode } from './signup-mode.js';
import { DbService, type Queryable } from '../db/db.service.js';
import type { RequestContext } from '../common/context.js';
import type { Principal, Role } from './auth.guard.js';
import { hashPassword, hashToken, newToken, verifyPassword } from './crypto.js';
import { inviteEmail, resetEmail, mailOn, queueEmail } from './emails.js';
import { MfaService } from './mfa.service.js';
import { LoginThrottle } from './login-throttle.js';
import { AuditService, requestInfo } from '../audit/audit.service.js';
import type { AddMemberDto, CreateTokenDto, SignupDto } from './auth.dto.js';

export const SESSION_DAYS = 30;
const INVITE_DAYS = 7;
const RESET_DAYS = 1;
/** A token made without saying how long it lasts. */
const TOKEN_DAYS = 365;
/** Someone who forgot their password gets at most one email in this many minutes. */
const FORGOT_EVERY_MINUTES = 5;

/**
 * Makes a token. `authMethod` records how its holder signed in: password, google, microsoft or saml.
 * `provesEmail` is for a link that goes to the account's inbox and is shown to nobody else.
 */
export async function issueToken(
  db: Queryable,
  t: {
    accountId: string; kind: string; name: string; workspaceId?: string | null; days?: number | null;
    authMethod?: string | null; provesEmail?: boolean;
  },
) {
  const token = newToken();
  const { rows } = await db.query(
    `INSERT INTO tokens (account_id, workspace_id, kind, name, token_hash, expires_at, auth_method, proves_email)
     VALUES ($1, $2, $3, $4, $5, CASE WHEN $6::int IS NULL THEN NULL ELSE now() + make_interval(days => $6::int) END, $7, $8)
     RETURNING id, kind, name, workspace_id, created_at, expires_at`,
    [t.accountId, t.workspaceId ?? null, t.kind, t.name, hashToken(token), t.days ?? null, t.authMethod ?? null, !!t.provesEmail],
  );
  return { token, ...rows[0] };
}

@Injectable()
export class AuthService {
  private readonly log = new Logger('Auth');

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly mfa: MfaService,
    private readonly throttle: LoginThrottle,
  ) {}

  /**
   * Unless sign-up is open, only a new server's first account may sign up, so there is a way in.
   * The lock, held until the transaction ends, lets one of two first sign-ups through.
   */
  async maySignUp(tx: Queryable): Promise<boolean> {
    if (signupMode() === 'open') return true;
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext('trace:first-account'))`);
    return !(await tx.query('SELECT 1 FROM accounts LIMIT 1')).rowCount;
  }

  async signup(dto: SignupDto) {
    const email = dto.email.toLowerCase();
    return this.db.tx(async (tx) => {
      if (!(await this.maySignUp(tx))) throw new ForbiddenException('sign-up is turned off on this server');
      const existing = await tx.query('SELECT 1 FROM accounts WHERE email = $1', [email]);
      if (existing.rowCount) throw new ConflictException('an account with this email exists; sign in instead');
      const { rows: acc } = await tx.query(
        'INSERT INTO accounts (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, name',
        [email, dto.name, await hashPassword(dto.password)],
      );
      const workspace = await this.addWorkspace(tx, acc[0], dto.workspaceName);
      const session = await issueToken(tx, {
        accountId: acc[0].id, kind: 'session', name: 'web', days: SESSION_DAYS, authMethod: 'password',
      });
      await this.audit.record({ accountId: acc[0].id, actor: email, action: 'auth.signup', details: { method: 'password' } }, tx);
      await this.audit.record({ workspaceId: workspace.id, accountId: acc[0].id, actor: email, action: 'workspace.created', target: workspace.name }, tx);
      return { token: session.token, expiresAt: session.expires_at, account: acc[0], workspace };
    });
  }

  async login(email: string, password: string, code?: string) {
    const ip = requestInfo.getStore()?.ip;
    // Too many recent failures from this address and email are refused before the password is checked.
    this.throttle.check(ip, email);
    const { rows } = await this.db.query('SELECT id, email, name, password_hash FROM accounts WHERE email = $1', [
      email.toLowerCase(),
    ]);
    // Same message and similar work whether or not the account exists, or has a password.
    const ok = await verifyPassword(password, rows[0]?.password_hash);
    if (!rows[0] || !ok) {
      this.throttle.fail(ip, email);
      // Only known accounts are logged: their workspaces' admins can see repeated failures.
      if (rows[0]) await this.audit.record({ accountId: rows[0].id, actor: rows[0].email, action: 'auth.login_failed' });
      throw new UnauthorizedException('wrong email or password');
    }
    // A wrong or missing two-step code still counts, so the code itself cannot be guessed freely.
    try {
      await this.mfa.require(rows[0].id, rows[0].email, code);
    } catch (err) {
      this.throttle.fail(ip, email);
      throw err;
    }
    this.throttle.clear(ip, email);
    const session = await issueToken(this.db, {
      accountId: rows[0].id, kind: 'session', name: 'web', days: SESSION_DAYS, authMethod: 'password',
    });
    await this.audit.record({ accountId: rows[0].id, actor: rows[0].email, action: 'auth.login', details: { method: 'password' } });
    return {
      token: session.token,
      expiresAt: session.expires_at,
      account: { id: rows[0].id, email: rows[0].email, name: rows[0].name },
      workspaces: await this.workspacesOf(rows[0].id, 'password'),
    };
  }

  /** Uses an invite or password link: sets the password, ends every other session and token, and signs in. */
  async acceptInvite(token: string, password: string, code?: string) {
    // A password link must not get around the second step. Asked before the link is used up.
    const { rows: owner } = await this.db.query(
      `SELECT a.id, a.email FROM tokens t JOIN accounts a ON a.id = t.account_id
       WHERE t.token_hash = $1 AND t.kind = 'invite' AND t.revoked_at IS NULL AND t.expires_at > now()`,
      [hashToken(token)],
    );
    if (owner[0]) await this.mfa.require(owner[0].id, owner[0].email, code);
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `UPDATE tokens SET revoked_at = now()
         WHERE token_hash = $1 AND kind = 'invite' AND revoked_at IS NULL AND expires_at > now()
         RETURNING account_id, name, proves_email, (SELECT email FROM accounts WHERE id = tokens.account_id) AS email`,
        [hashToken(token)],
      );
      if (!rows[0]) throw new UnauthorizedException('this link is invalid, was used already or has expired; ask an admin for a new one');
      const { account_id: accountId, email, name, proves_email: proved } = rows[0];
      await tx.query(
        'UPDATE accounts SET password_hash = $1, email_proved_at = COALESCE(email_proved_at, CASE WHEN $3 THEN now() END) WHERE id = $2',
        [await hashPassword(password), accountId, proved],
      );
      await this.endSessions(tx, accountId, { tokens: true });
      const session = await issueToken(tx, { accountId, kind: 'session', name: 'web', days: SESSION_DAYS, authMethod: 'password' });
      await this.audit.record({ accountId, actor: email, action: name === 'reset' ? 'auth.password_reset' : 'auth.invite_accepted' }, tx);
      return { token: session.token, expiresAt: session.expires_at };
    });
  }

  async link(token: string) {
    const { rows } = await this.db.query(
      `SELECT a.email, a.name, t.name = 'reset' AS reset FROM tokens t JOIN accounts a ON a.id = t.account_id
       WHERE t.token_hash = $1 AND t.kind = 'invite' AND t.revoked_at IS NULL AND t.expires_at > now()`,
      [hashToken(token)],
    );
    if (!rows[0]) throw new UnauthorizedException('this link is invalid, was used already or has expired; ask an admin for a new one');
    return rows[0];
  }

  async changePassword(me: Principal, current: string, password: string, endTokens = true) {
    if (me.kind !== 'session') throw new ForbiddenException('sign in to change your password; a token cannot');
    const { rows } = await this.db.query('SELECT password_hash FROM accounts WHERE id = $1', [me.accountId]);
    if (!rows[0].password_hash) throw new BadRequestException('you sign in without a password, so there is none to change');
    if (!(await verifyPassword(current, rows[0].password_hash))) {
      await this.audit.record({ action: 'auth.password_change_failed' });
      throw new BadRequestException('the current password is wrong');
    }
    const hash = await hashPassword(password);
    return this.db.tx(async (tx) => {
      await tx.query('UPDATE accounts SET password_hash = $1 WHERE id = $2', [hash, me.accountId]);
      await this.endSessions(tx, me.accountId, { keep: me.tokenId, tokens: endTokens });
      await this.audit.record({ action: 'auth.password_changed', details: { tokensEnded: endTokens } }, tx);
      return { ok: true };
    });
  }

  /** Never says whether the account exists, and doesn't wait, so the time taken doesn't either. */
  forgot(email: string) {
    if (!mailOn()) throw new BadRequestException('this server does not send email; ask an admin of your workspace for a password link');
    this.sendReset(email.toLowerCase()).catch((err) => this.log.error(`password email: ${err}`));
    return { ok: true };
  }

  private async sendReset(email: string) {
    await this.db.tx(async (tx) => {
      // The lock makes two requests at once send one email.
      const { rows } = await tx.query('SELECT id, email, name FROM accounts WHERE email = $1 AND password_hash IS NOT NULL FOR UPDATE', [email]);
      if (!rows[0]) return;
      const recent = await tx.query(
        `SELECT 1 FROM tokens WHERE account_id = $1 AND kind = 'invite' AND name = 'reset' AND revoked_at IS NULL
         AND created_at > now() - make_interval(mins => $2)`,
        [rows[0].id, FORGOT_EVERY_MINUTES],
      );
      if (recent.rowCount) return;
      // Earlier links keep working, so nobody can cancel a link an admin handed out.
      const t = await issueToken(tx, { accountId: rows[0].id, kind: 'invite', name: 'reset', days: RESET_DAYS, provesEmail: true });
      await queueEmail(tx, rows[0].email, resetEmail(rows[0].name, t.token), t.expires_at);
      await this.audit.record({ accountId: rows[0].id, actor: rows[0].email, action: 'auth.password_link', details: { by: 'email' } }, tx);
    });
  }

  /** Ends the account's sessions, but `keep`, and its unused links. `tokens` ends the ones for scripts and CI too. */
  private async endSessions(db: Queryable, accountId: string, { keep = null, tokens }: { keep?: string | null; tokens: boolean }) {
    await db.query(
      `UPDATE tokens SET revoked_at = now()
       WHERE account_id = $1 AND ($3 OR kind IN ('session', 'invite')) AND revoked_at IS NULL AND id IS DISTINCT FROM $2::uuid`,
      [accountId, keep, tokens],
    );
  }

  /**
   * Single sign-on just showed whose email this is. If nobody had before, whoever made the account may be someone
   * else, so every way in from before ends. Returns whether a password was among them.
   */
  async proveEmail(tx: Queryable, accountId: string): Promise<boolean> {
    const { rows } = await tx.query('SELECT password_hash IS NOT NULL AS had FROM accounts WHERE id = $1 AND email_proved_at IS NULL FOR UPDATE', [accountId]);
    if (!rows[0]) return false;
    await tx.query('UPDATE accounts SET email_proved_at = now(), password_hash = NULL WHERE id = $1', [accountId]);
    await tx.query('DELETE FROM account_mfa WHERE account_id = $1', [accountId]);
    await this.endSessions(tx, accountId, { tokens: true });
    return rows[0].had;
  }

  async logout(me: Principal) {
    await this.db.query('UPDATE tokens SET revoked_at = now() WHERE id = $1', [me.tokenId]);
    await this.audit.record({ action: 'auth.logout' });
    return { ok: true };
  }

  async me(me: Principal) {
    return {
      account: { id: me.accountId, email: me.email, name: me.name },
      actor: me.actor,
      tokenKind: me.kind,
      authMethod: me.authMethod ?? 'password',
      workspaces: await this.workspacesOf(me.accountId, me.authMethod, me.tokenWorkspaceId),
    };
  }

  async workspacesOf(accountId: string, authMethod: string | null, only: string | null = null) {
    const { rows } = await this.db.query(
      `SELECT w.id, w.name, u.role, u.id AS user_id, w.sso_required, w.mfa_required, NOT mfa_ok(w.id, u.account_id, $3) AS mfa_missing FROM users u JOIN workspaces w ON w.id = u.workspace_id
       WHERE u.account_id = $1 AND u.deactivated_at IS NULL AND ($2::uuid IS NULL OR w.id = $2) ORDER BY w.name`,
      [accountId, only, authMethod],
    );
    return rows;
  }

  async addWorkspace(db: Queryable, account: { id: string; email: string; name: string }, name: string) {
    const { rows: ws } = await db.query('INSERT INTO workspaces (name) VALUES ($1) RETURNING id, name', [name]);
    const { rows: member } = await db.query(
      `INSERT INTO users (workspace_id, account_id, email, name, role) VALUES ($1, $2, $3, $4, 'owner') RETURNING id`,
      [ws[0].id, account.id, account.email, account.name],
    );
    return { ...ws[0], role: 'owner', user_id: member[0].id };
  }

  async createWorkspace(me: Principal, name: string) {
    if (me.kind === 'agent') throw new ForbiddenException('agent tokens cannot create workspaces');
    return this.db.tx(async (tx) => {
      // An owner can invite anyone, so without open sign-up only people who run a workspace already may start another.
      if (signupMode() !== 'open') {
        const { rowCount } = await tx.query(
          `SELECT 1 FROM users WHERE account_id = $1 AND role IN ('owner', 'admin') AND deactivated_at IS NULL LIMIT 1`, [me.accountId],
        );
        if (!rowCount) throw new ForbiddenException('sign-up is turned off on this server, so only admins and owners can create workspaces');
      }
      const ws = await this.addWorkspace(tx, { id: me.accountId, email: me.email, name: me.name }, name);
      await this.audit.record({ workspaceId: ws.id, action: 'workspace.created', target: name }, tx);
      return ws;
    });
  }

  // ---- tokens ----

  async createToken(me: Principal, dto: CreateTokenDto) {
    if (me.kind !== 'session') throw new ForbiddenException('sign in to make a token; a token cannot make another');
    // Left out, a token lasts a year; null is a token without an end.
    const days = dto.expiresInDays === undefined ? TOKEN_DAYS : dto.expiresInDays;
    if (dto.kind === 'agent') {
      if (!dto.workspaceId) throw new BadRequestException('agent tokens need a workspaceId');
      const { rows } = await this.db.query('SELECT role FROM users WHERE workspace_id = $1 AND account_id = $2 AND deactivated_at IS NULL', [
        dto.workspaceId, me.accountId,
      ]);
      if (!rows[0] || rows[0].role === 'viewer') {
        throw new ForbiddenException('you need the member role in that workspace to make an agent token');
      }
    }
    const t = await issueToken(this.db, {
      accountId: me.accountId, kind: dto.kind, name: dto.name,
      workspaceId: dto.kind === 'agent' ? dto.workspaceId : null, days,
      authMethod: me.authMethod, // a token made from a Google session counts as a Google sign-in
    });
    await this.audit.record({
      workspaceId: dto.kind === 'agent' ? dto.workspaceId : null, action: 'token.created', target: dto.name,
      details: { kind: dto.kind, expiresInDays: days },
    });
    return { ...t, note: 'Copy the token now; it is not shown again.' };
  }

  async listTokens(me: Principal) {
    const { rows } = await this.db.query(
      `SELECT id, kind, name, workspace_id, created_at, last_used_at, expires_at FROM tokens
       WHERE account_id = $1 AND kind IN ('personal', 'agent', 'session') AND revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at > now())
       ORDER BY created_at DESC`,
      [me.accountId],
    );
    return rows;
  }

  async revokeToken(me: Principal, id: string) {
    const { rows } = await this.db.query(
      `UPDATE tokens SET revoked_at = now() WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL
       RETURNING name, kind, workspace_id`,
      [id, me.accountId],
    );
    if (!rows[0]) throw new NotFoundException('token not found');
    await this.audit.record({
      workspaceId: rows[0].kind === 'agent' ? rows[0].workspace_id : null, action: 'token.revoked', target: rows[0].name,
      details: { kind: rows[0].kind },
    });
    return { ok: true };
  }

  // ---- members ----

  /** The workspace's people. `all` adds removed ones, for admins. */
  async listMembers(ctx: RequestContext, all = false) {
    const { rows } = await this.db.query(
      `SELECT u.id, u.email, u.name, u.role, a.password_hash IS NULL AND s.account_id IS NULL AS invited,
              a.password_hash IS NOT NULL AS has_password,
              EXISTS (SELECT 1 FROM account_mfa m WHERE m.account_id = a.id AND m.on_at IS NOT NULL) AS mfa, u.deactivated_at IS NOT NULL AS removed
       FROM users u JOIN accounts a ON a.id = u.account_id
       LEFT JOIN (SELECT DISTINCT account_id FROM sso_identities) s ON s.account_id = a.id
       WHERE u.workspace_id = $1 AND (u.deactivated_at IS NULL OR $2) ORDER BY u.deactivated_at IS NOT NULL, u.name`,
      [ctx.workspaceId, all && (ctx.role === 'admin' || ctx.role === 'owner')],
    );
    return rows;
  }

  async addMember(ctx: RequestContext, me: Principal, dto: AddMemberDto) {
    const role: Role = dto.role ?? 'member';
    if (role === 'owner' && ctx.role !== 'owner') throw new ForbiddenException('only an owner can add an owner');
    const email = dto.email.toLowerCase();
    return this.db.tx(async (tx) => {
      let { rows: acc } = await tx.query('SELECT id, email, name, password_hash, email_proved_at FROM accounts WHERE email = $1', [email]);
      if (acc[0] && !acc[0].email_proved_at && !dto.unproved) {
        // Whoever made the account gets in, and that may not be the person with this email.
        const { rowCount: known } = await tx.query('SELECT 1 FROM users WHERE workspace_id = $1 AND account_id = $2', [ctx.workspaceId, acc[0].id]);
        if (!known) {
          throw new ConflictException({
            statusCode: 409, unproved: true,
            message: `${email} already has an account here, and Trace can't tell whether it is really theirs. Ask them first, then confirm to add them.`,
          });
        }
      }
      if (!acc[0]) {
        ({ rows: acc } = await tx.query(
          'INSERT INTO accounts (email, name) VALUES ($1, $2) RETURNING id, email, name, password_hash',
          [email, dto.name],
        ));
      }
      // Someone removed earlier comes back as the same member, with their work.
      const { rows: member } = await tx.query(
        `INSERT INTO users (workspace_id, account_id, email, name, role) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, account_id) DO UPDATE SET deactivated_at = NULL, role = EXCLUDED.role
           WHERE users.deactivated_at IS NOT NULL AND (users.role <> 'owner' OR $6)
         RETURNING id, email, name, role`,
        [ctx.workspaceId, acc[0].id, acc[0].email, acc[0].name, role, ctx.role === 'owner'],
      );
      if (!member[0]) throw new ConflictException(`${email} is already a member, or was an owner whom only an owner can add back`);
      // People who can't sign in yet get a one-time link to set a password.
      const { rows: sso } = await tx.query('SELECT 1 FROM sso_identities WHERE account_id = $1 LIMIT 1', [acc[0].id]);
      const waiting = !acc[0].password_hash && !sso[0];
      const invite = waiting && (await this.mayHandOutLink(tx, me, acc[0].id)) ? await this.sendInvite(tx, ctx, me, acc[0]) : null;
      await this.audit.record(
        { workspaceId: ctx.workspaceId, action: 'member.added', target: email, details: { role, invited: !!invite } }, tx,
      );
      return { ...member[0], invited: waiting, inviteToken: invite?.token ?? null, emailed: invite?.emailed ?? false };
    });
  }

  private async sendInvite(tx: Queryable, ctx: RequestContext, me: Principal, account: { id: string; email: string; name: string }) {
    const t = await issueToken(tx, { accountId: account.id, kind: 'invite', name: 'invite', days: INVITE_DAYS });
    if (mailOn()) {
      // A link of its own: the inviter sees the other one, so that one doesn't show who has the inbox.
      const own = await issueToken(tx, { accountId: account.id, kind: 'invite', name: 'invite', days: INVITE_DAYS, provesEmail: true });
      const { rows } = await tx.query('SELECT name FROM workspaces WHERE id = $1', [ctx.workspaceId]);
      await queueEmail(tx, account.email, inviteEmail(account.name, me.name, rows[0].name, own.token), own.expires_at);
    }
    return { ...t, emailed: mailOn() };
  }

  /**
   * Whoever holds a link can sign in as that person, and an account reaches every workspace it is
   * in. So only someone who already runs all of them, over that person's role, may hand one out.
   */
  private async mayHandOutLink(db: Queryable, me: Principal, accountId: string): Promise<boolean> {
    if (me.kind !== 'session') {
      // Scripts may invite new people, not get into accounts that are in use.
      const { rows } = await db.query('SELECT password_hash FROM accounts WHERE id = $1', [accountId]);
      if (rows[0]?.password_hash) return false;
    }
    const { rows } = await db.query(
      `SELECT NOT EXISTS (
         SELECT 1 FROM users t WHERE t.account_id = $1 AND t.deactivated_at IS NULL AND NOT EXISTS (
           SELECT 1 FROM users a WHERE a.account_id = $2 AND a.workspace_id = t.workspace_id AND a.deactivated_at IS NULL
             AND (a.role = 'owner' OR (a.role = 'admin' AND t.role <> 'owner'
               -- A link is a way in, so it must not open a project, or do more in one, than the admin can.
               AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.workspace_id = t.workspace_id
                 AND NOT project_permissions(p.id, t.id) <@ project_permissions(p.id, a.id)))))) AS ok`,
      [accountId, me.accountId],
    );
    return rows[0].ok;
  }

  async memberLink(ctx: RequestContext, me: Principal, id: string) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT a.id, a.email, a.name, a.password_hash IS NOT NULL AS has_password,
                EXISTS (SELECT 1 FROM sso_identities s WHERE s.account_id = a.id) AS sso
         FROM users u JOIN accounts a ON a.id = u.account_id
         WHERE u.id = $1 AND u.workspace_id = $2 AND u.deactivated_at IS NULL FOR UPDATE OF a`,
        [id, ctx.workspaceId],
      );
      const who = rows[0];
      if (!who) throw new NotFoundException('member not found');
      if (who.id === me.accountId) throw new BadRequestException('change your own password from your account menu');
      if (!who.has_password && who.sso) throw new BadRequestException(`${who.email} signs in through a provider and has no password`);
      if (!(await this.mayHandOutLink(tx, me, who.id))) {
        throw new ForbiddenException(`${who.email} is an owner, belongs to another workspace too, or can do more in a project than you, so ask an owner to make this link`);
      }
      // Earlier links stop working.
      await tx.query(`UPDATE tokens SET revoked_at = now() WHERE account_id = $1 AND kind = 'invite' AND revoked_at IS NULL`, [who.id]);
      let link;
      if (who.has_password) {
        const t = await issueToken(tx, { accountId: who.id, kind: 'invite', name: 'reset', days: RESET_DAYS });
        if (mailOn()) {
          const own = await issueToken(tx, { accountId: who.id, kind: 'invite', name: 'reset', days: RESET_DAYS, provesEmail: true });
          await queueEmail(tx, who.email, resetEmail(who.name, own.token), own.expires_at);
        }
        link = { ...t, emailed: mailOn() };
      } else {
        link = await this.sendInvite(tx, ctx, me, who);
      }
      await this.audit.record(
        { workspaceId: ctx.workspaceId, action: who.has_password ? 'auth.password_link' : 'member.invited_again', target: who.email }, tx,
      );
      return { reset: who.has_password, token: link.token, expiresAt: link.expires_at, emailed: link.emailed };
    });
  }

  /** For someone who lost their phone. As sensitive as a password link, so the same people may do it. */
  async resetMfa(ctx: RequestContext, me: Principal, id: string) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        'SELECT account_id, email FROM users WHERE id = $1 AND workspace_id = $2 AND deactivated_at IS NULL', [id, ctx.workspaceId],
      );
      const who = rows[0];
      if (!who) throw new NotFoundException('member not found');
      if (who.account_id === me.accountId) throw new BadRequestException('change your own two-step sign-in from your account menu');
      if (me.kind !== 'session') throw new ForbiddenException('sign in to do this; a token cannot');
      if (!(await this.mayHandOutLink(tx, me, who.account_id))) {
        throw new ForbiddenException(`${who.email} is an owner, belongs to another workspace too, or can do more in a project than you, so ask an owner to do this`);
      }
      const { rowCount } = await tx.query('DELETE FROM account_mfa WHERE account_id = $1 AND on_at IS NOT NULL', [who.account_id]);
      if (!rowCount) throw new BadRequestException(`${who.email} has no two-step sign-in`);
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'member.mfa_reset', target: who.email }, tx);
      return { ok: true };
    });
  }

  async removeMember(ctx: RequestContext, me: Principal, id: string) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query(
        'SELECT account_id, email, role FROM users WHERE id = $1 AND workspace_id = $2 AND deactivated_at IS NULL FOR UPDATE', [id, ctx.workspaceId],
      );
      if (!rows[0]) throw new NotFoundException('member not found');
      if (rows[0].account_id === me.accountId) throw new BadRequestException("you can't remove yourself");
      if (rows[0].role === 'owner' && ctx.role !== 'owner') throw new ForbiddenException('only an owner can remove an owner');
      await tx.query('UPDATE users SET deactivated_at = now() WHERE id = $1', [id]);
      await tx.query('DELETE FROM project_members WHERE user_id = $1', [id]);
      await tx.query('DELETE FROM user_group_members WHERE user_id = $1', [id]);
      // Their rules and apps go on with the access of whoever removed them.
      await tx.query('UPDATE automation_rules SET owner_id = $2 WHERE owner_id = $1', [id, ctx.userId]);
      await tx.query('UPDATE app_installs SET owner_id = $2 WHERE owner_id = $1', [id, ctx.userId]);
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'member.removed', target: rows[0].email }, tx);
      return { ok: true };
    });
  }

  async updateMember(ctx: RequestContext, id: string, role: Role) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query('SELECT role FROM users WHERE id = $1 AND workspace_id = $2 AND deactivated_at IS NULL FOR UPDATE', [
        id, ctx.workspaceId,
      ]);
      if (!rows[0]) throw new NotFoundException('member not found');
      if ((rows[0].role === 'owner' || role === 'owner') && ctx.role !== 'owner') {
        throw new ForbiddenException('only an owner can grant or remove the owner role');
      }
      if (rows[0].role === 'owner' && role !== 'owner') {
        const { rows: owners } = await tx.query(
          `SELECT count(*)::int AS n FROM users WHERE workspace_id = $1 AND role = 'owner' AND deactivated_at IS NULL`,
          [ctx.workspaceId],
        );
        if (owners[0].n <= 1) throw new BadRequestException('a workspace needs at least one owner');
      }
      const { rows: updated } = await tx.query('UPDATE users SET role = $1 WHERE id = $2 RETURNING id, email, name, role', [
        role, id,
      ]);
      await this.audit.record(
        { workspaceId: ctx.workspaceId, action: 'member.role_changed', target: updated[0].email, details: { from: rows[0].role, to: role } },
        tx,
      );
      return updated[0];
    });
  }
}

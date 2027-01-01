import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { DbService } from '../db/db.service.js';
import { requestInfo } from '../audit/audit.service.js';
import { hashToken } from './crypto.js';

export const ROLES = ['viewer', 'member', 'admin', 'owner'] as const;
export type Role = (typeof ROLES)[number];
export const roleAtLeast = (role: Role, min: Role) => ROLES.indexOf(role) >= ROLES.indexOf(min);

/** Who is calling, from their bearer token. */
export interface Principal {
  accountId: string;
  email: string;
  name: string;
  tokenId: string;
  kind: 'session' | 'personal' | 'agent';
  /** Agent tokens are tied to one workspace. */
  tokenWorkspaceId: string | null;
  /** How changes are attributed: the email, or `agent:<token name>`. */
  actor: string;
  /** How the token's holder signed in: password, google, microsoft or saml (null for old tokens: password). */
  authMethod: string | null;
}

/** The caller's membership of the workspace named by `x-trace-workspace`. */
export interface Membership {
  workspaceId: string;
  userId: string;
  role: Role;
}

export interface AuthState {
  principal: Principal;
  membership: Membership | null;
}

export type AuthedRequest = Request & { auth?: AuthState };

const PUBLIC = 'trace:public';
const MIN_ROLE = 'trace:min-role';
const PEOPLE_ONLY = 'trace:people-only';
/** Route needs no token: health, sign-up, sign-in, accepting an invite. */
export const Public = () => SetMetadata(PUBLIC, true);
/** Route needs at least this workspace role. Writes default to `member`, reads to `viewer`. */
export const MinRole = (role: Role) => SetMetadata(MIN_ROLE, role);
/**
 * Route an agent token must never reach, whatever role it carries: it changes members, roles,
 * groups, sign-in rules, keys, apps or automation, or takes a decision meant for a person
 * (approving test cases, accepting AI drafts). Agent tokens inherit the full role of whoever made
 * them, so without this an owner's agent token could, for example, invite a human admin.
 */
export const PeopleOnly = () => SetMetadata(PEOPLE_ONLY, true);
export const peopleOnlyKey = PEOPLE_ONLY;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Global guard: checks the bearer token, then, when the request names a
 * workspace, that the caller belongs to it with a high enough role.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: DbService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;

    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const principal = await this.authenticate(req.header('authorization'));
    const info = requestInfo.getStore();
    if (info) Object.assign(info, { accountId: principal.accountId, actor: principal.actor });

    let workspaceId = req.header('x-trace-workspace') || null;
    if (principal.tokenWorkspaceId) {
      if (workspaceId && workspaceId !== principal.tokenWorkspaceId) {
        throw new ForbiddenException('this agent token belongs to another workspace');
      }
      workspaceId = principal.tokenWorkspaceId;
    }

    let membership: Membership | null = null;
    if (workspaceId) {
      membership = await memberOf(this.db, workspaceId, principal);
      const min =
        this.reflector.getAllAndOverride<Role>(MIN_ROLE, targets) ?? (req.method === 'GET' ? 'viewer' : 'member');
      if (!roleAtLeast(membership.role, min)) {
        throw new ForbiddenException(`this needs the ${min} role; you are ${membership.role}`);
      }
    }

    req.auth = { principal, membership };
    return true;
  }

  private authenticate(header: string | undefined): Promise<Principal> {
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    return principalFromToken(this.db, token);
  }
}

/** Who holds this bearer token. Throws 401 when it is missing, invalid, expired or revoked. */
export async function principalFromToken(db: DbService, token: string): Promise<Principal> {
  if (!token) throw new UnauthorizedException('sign in, or send Authorization: Bearer <token>');
  const { rows } = await db.query(
    `UPDATE tokens t SET last_used_at = now()
     FROM accounts a
     WHERE t.token_hash = $1 AND a.id = t.account_id AND t.kind <> 'invite'
       AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())
     RETURNING t.id, t.kind, t.name, t.workspace_id, t.auth_method, a.id AS account_id, a.email, a.name AS account_name`,
    [hashToken(token)],
  );
  const t = rows[0];
  if (!t) throw new UnauthorizedException('token is invalid, expired or revoked');
  return {
    accountId: t.account_id,
    email: t.email,
    name: t.account_name,
    tokenId: t.id,
    kind: t.kind,
    tokenWorkspaceId: t.workspace_id,
    actor: t.kind === 'agent' ? `agent:${t.name}` : t.email,
    authMethod: t.auth_method,
  };
}

/** The principal's membership of a workspace. Throws 403 when they are not a member, or the workspace needs SSO they did not use. */
export async function memberOf(db: DbService, workspaceId: string, principal: Principal): Promise<Membership> {
  if (!UUID.test(workspaceId)) throw new ForbiddenException('x-trace-workspace must be a workspace id');
  if (principal.tokenWorkspaceId && principal.tokenWorkspaceId !== workspaceId) {
    throw new ForbiddenException('this agent token belongs to another workspace');
  }
  const { rows } = await db.query(
    `SELECT u.id, u.role, sso_ok(w.id, $3) AS sso_ok, mfa_ok(w.id, u.account_id, $3) AS mfa_ok FROM users u JOIN workspaces w ON w.id = u.workspace_id
     WHERE u.workspace_id = $1 AND u.account_id = $2 AND u.deactivated_at IS NULL`,
    [workspaceId, principal.accountId, principal.authMethod],
  );
  if (!rows[0]) throw new ForbiddenException('you are not a member of this workspace');
  if (rows[0].sso_ok === false) {
    throw new ForbiddenException('this workspace requires single sign-on; sign in that way instead of with a password');
  }
  if (rows[0].mfa_ok === false) {
    throw new ForbiddenException('this workspace requires two-step sign-in; turn it on from your account menu and try again');
  }
  return { workspaceId, userId: rows[0].id, role: rows[0].role };
}

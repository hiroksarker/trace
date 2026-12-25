import { CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthedRequest } from '../auth/auth.guard.js';
import { DbService } from '../db/db.service.js';
import {
  NEEDS,
  needed,
  PERMISSION_INFO,
  PROJECT_FROM,
  PROJECT_LOOKUPS,
  projectKeysOf,
  type AccessVia,
  type Needs,
  type Permission,
  type ProjectLookup,
} from './permissions.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the caller may do in one project, worked out by the guard. */
export interface ProjectAccess {
  key: string;
  permissions: Permission[];
  /** The caller's project role, or how they got in ("Workspace owner", "QA (Contractors)"). */
  role: string;
  /** The rule that decided, from project_access() in db/migrations/0056. */
  via: AccessVia;
  /** When this access ends (or ended), if it has a date. */
  expiresAt: string | null;
}

export type AccessRequest = AuthedRequest & { projectAccess?: Record<string, ProjectAccess> };

/** The caller's permissions and role in a project; empty when they cannot see it. */
export async function accessFor(db: DbService, workspaceId: string, userId: string, key: string): Promise<ProjectAccess | null> {
  const { rows } = await db.query(
    `SELECT p.key, a.permissions, a.role, a.via, a.expires_at
     FROM projects p LEFT JOIN LATERAL project_access(p.id, $3) a ON true
     WHERE p.workspace_id = $1 AND p.key = $2`,
    [workspaceId, key.toUpperCase(), userId],
  );
  if (!rows[0]) return null;
  const a = rows[0];
  return { key: a.key, permissions: a.permissions ?? [], role: a.role ?? 'None', via: a.via ?? 'none', expiresAt: a.expires_at ?? null };
}

/**
 * Second global guard, after AuthGuard: when a route works inside a project (by `:key`, an item,
 * case or run ref, or a lookup named with @ProjectFrom), checks the caller's project permissions.
 * A project the caller can't browse answers 404, as if it did not exist.
 */
@Injectable()
export class ProjectAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: DbService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AccessRequest>();
    const membership = req.auth?.membership;
    if (!membership) return true;
    const targets = [context.getHandler(), context.getClass()];

    const params = (req.params ?? {}) as Record<string, string | undefined>;
    const keys = projectKeysOf(params);
    const unnamed = new Set<string>();
    const from = this.reflector.getAllAndOverride<{ lookup: ProjectLookup; param: string } | undefined>(PROJECT_FROM, targets);
    if (from) {
      const id = params[from.param];
      if (id && UUID.test(id)) {
        const { rows } = await this.db.query(PROJECT_LOOKUPS[from.lookup], [id]);
        // The caller gave only an id, so a refusal must not tell them which project it is in.
        if (rows[0] && !keys.includes(rows[0].key)) {
          keys.push(rows[0].key);
          unnamed.add(rows[0].key);
        }
      }
    }
    if (!keys.length) return true;

    const needs = needed(this.reflector.getAllAndOverride<Needs | undefined>(NEEDS, targets), req);
    req.projectAccess = {};
    for (const key of keys) {
      const access = await accessFor(this.db, membership.workspaceId, membership.userId, key);
      if (!access) continue; // the route's own lookup answers 404
      if (!access.permissions.includes('browse')) throw new NotFoundException(unnamed.has(key) ? 'not found' : `project ${key} not found`);
      const missing = needs.filter((p) => !access.permissions.includes(p));
      if (missing.length) {
        throw new ForbiddenException(
          `you need the "${PERMISSION_INFO[missing[0]].label}" permission in ${access.key}; your project role is ${access.role}`,
        );
      }
      req.projectAccess[access.key] = access;
    }
    return true;
  }
}

/**
 * SQL that is true when the member can't browse the project whose key is `key` (an SQL expression), so rows
 * that only name a project by its key can be left out. False for a key that is empty or no project.
 */
export function hiddenKey(userId: string, workspace: string, key: string): string {
  return `EXISTS (SELECT 1 FROM projects hp WHERE hp.workspace_id = ${workspace} AND hp.key = ${key} AND NOT ${browsable(userId, 'hp')})`;
}

/** SQL that keeps rows whose `projects` list is empty (every project) or has one the member can browse. */
export function anyBrowsable(userId: string, alias: string): string {
  return `(cardinality(${alias}.projects) = 0 OR EXISTS (SELECT 1 FROM projects p
    WHERE p.workspace_id = ${alias}.workspace_id AND p.key = ANY(${alias}.projects) AND ${browsable(userId)}))`;
}

/** SQL for a row's `projects` list without the ones the member can't browse. */
export function browsableKeys(userId: string, alias: string): string {
  return `ARRAY(SELECT k FROM unnest(${alias}.projects) WITH ORDINALITY x(k, n) WHERE NOT ${hiddenKey(userId, `${alias}.workspace_id`, 'k')} ORDER BY n)`;
}

/**
 * Whether a rule or app set up by `ownerId` works in a project that `userId` can't open. Rules and apps run
 * with their owner's access, so someone who opens less must not change, run or remove them.
 */
export async function reachesFurther(db: DbService, workspaceId: string, ownerId: string | null, userId: string, projects: string[]): Promise<boolean> {
  if (!ownerId || ownerId === userId) return false;
  const { rows } = await db.query(
    `SELECT 1 FROM projects p WHERE p.workspace_id = $1 AND (cardinality($2::text[]) = 0 OR p.key = ANY($2))
       AND ${browsable(ownerId)} AND NOT ${browsable(userId)} LIMIT 1`,
    [workspaceId, projects],
  );
  return rows.length > 0;
}

/** The keys of the workspace's projects the member can't browse. */
export async function hiddenProjects(db: DbService, workspaceId: string, userId: string): Promise<{ id: string; key: string }[]> {
  const { rows } = await db.query(`SELECT p.id, p.key FROM projects p WHERE p.workspace_id = $1 AND NOT ${browsable(userId)}`, [workspaceId]);
  return rows as { id: string; key: string }[];
}

const PROJECT_CLAUSE = /\bproject\s*(?:!=|=|~|(?:not\s+)?in\b)\s*(\([^)]*\)|"[^"]*"|'[^']*'|[^\s)]+)/gi;

/** Whether a TQL query names one of these projects: in a `project` condition, or by one of its refs, such as WEB-12. */
export function namesProject(query: string | null | undefined, hidden: { key: string }[]): boolean {
  if (!query || !hidden.length) return false;
  const named = [...query.matchAll(PROJECT_CLAUSE)].map((m) => m[1]).join(' ');
  return hidden.some(
    ({ key }) => new RegExp(`(?<![A-Z0-9_])${key}(?![A-Z0-9_])`, 'i').test(named) || new RegExp(`(?<![A-Z0-9_])${key}-(?:[A-Z]+-)?\\d`, 'i').test(query),
  );
}

/** SQL that keeps only projects the member can browse; `p` is the projects alias. The id comes from the database. */
export function browsable(userId: string, alias = 'p'): string {
  if (!UUID.test(userId)) throw new Error('bad member id');
  return `'browse' = ANY(project_permissions(${alias}.id, '${userId}'::uuid))`;
}

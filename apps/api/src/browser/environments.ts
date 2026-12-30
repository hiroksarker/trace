import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { SecretBox } from '../common/secret-box.js';
import type { DbService, Queryable } from '../db/db.service.js';
import { projectByKey } from '../projects/projects.service.js';
import { resolveUrl } from './steps.js';

/** Where an app under test runs, with the values its tests use as `{{name}}`. */

export interface Variable {
  name: string;
  value?: string;
  /** A secret's value, encrypted; it is only ever given to a runner. */
  sealed?: string;
}
export interface VariableInput {
  name: string;
  /** Leave it out for a secret to keep the one saved. */
  value?: string;
  secret?: boolean;
}
/** What the browser is asked for before the site opens (HTTP authentication). */
export interface Login { user: string; sealed: string }

export interface EnvironmentInput {
  name: string;
  baseUrl: string;
  /** Left out: as it was. Null: none. Without a password: the one saved. */
  login?: { user: string; password?: string } | null;
  variables?: VariableInput[];
}
interface EnvironmentRow {
  id: string;
  name: string;
  base_url: string;
  variables: Variable[];
  login: Login | null;
  updated_by: string;
  updated_at: string;
}

const NAME = /^[A-Za-z_][\w.-]{0,39}$/;
/** Values Trace makes itself. */
const TAKEN = new Set(['random']);

/** The variables ready to save: secrets sealed, and those sent without a value kept as they were. */
export function sealVariables(input: VariableInput[], before: Variable[], seal: (plain: string) => string): Variable[] {
  const seen = new Set<string>();
  return input.map((v) => {
    const name = v.name.trim();
    if (!NAME.test(name)) throw new Error(`"${name}" can't name a variable; use letters, digits, "_", "-" or ".", starting with a letter`);
    if (TAKEN.has(name)) throw new Error(`{{${name}}} is made by Trace; give yours another name`);
    if (seen.has(name)) throw new Error(`there are two variables named ${name}`);
    seen.add(name);
    if (!v.secret) return { name, value: v.value ?? '' };
    if (v.value) return { name, sealed: seal(v.value) };
    const old = before.find((b) => b.name === name)?.sealed;
    if (!old) throw new Error(`give the secret ${name} a value`);
    return { name, sealed: old };
  });
}

/** The login ready to save: the password sealed, or kept when it isn't sent. */
export function sealLogin(input: EnvironmentInput['login'], before: Login | null, seal: (plain: string) => string, moved = false): Login | null {
  // Otherwise anyone who may change the address could have the saved password sent to a server of their own.
  if (before && moved && input !== null && !input?.password) throw new Error("the address is another site now: write the password the browser asks for again, or take the login away");
  if (input === undefined) return before;
  if (!input) return null;
  const user = input.user.trim();
  if (!user || user.includes(':')) throw new Error("the browser's login needs a user, without a colon");
  if (input.password) return { user, sealed: seal(input.password) };
  if (!before) throw new Error("the browser's login needs a password");
  return { user, sealed: before.sealed };
}

/** The login for a runner, and the site it is for: no other address gets it. */
export function openLogin(login: Login | null | undefined, site: string): { login?: { site: string; username: string; password: string } } {
  if (!login) return {};
  const box = SecretBox.fromEnv();
  if (!box) throw new ServiceUnavailableException('secrets need TRACE_SECRET_KEY to be set on the server');
  return { login: { site, username: login.user, password: box.open(login.sealed) } };
}

/** An environment as people see it: a secret says only that it is set. */
const present = (e: EnvironmentRow) => ({
  id: e.id, name: e.name, baseUrl: e.base_url, updatedBy: e.updated_by, updatedAt: e.updated_at,
  login: e.login ? { user: e.login.user } : null,
  variables: e.variables.map((v) => (v.sealed ? { name: v.name, secret: true, value: null } : { name: v.name, secret: false, value: v.value ?? '' })),
});

export async function listEnvironments(db: Queryable, ctx: RequestContext, key: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  const { rows } = await db.query<EnvironmentRow>('SELECT * FROM test_environments WHERE project_id = $1 ORDER BY lower(name)', [project.id]);
  return rows.map(present);
}

export async function environmentOf(db: Queryable, projectId: string, id: string): Promise<EnvironmentRow> {
  const { rows } = await db.query<EnvironmentRow>('SELECT * FROM test_environments WHERE id = $1 AND project_id = $2', [id, projectId]);
  if (!rows[0]) throw new NotFoundException('that environment is not in this project');
  return rows[0];
}

export async function saveEnvironment(db: DbService, ctx: RequestContext, key: string, dto: EnvironmentInput, id?: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  try {
    resolveUrl('/', dto.baseUrl);
  } catch {
    throw new BadRequestException('the address must start with http:// or https://');
  }
  return db.tx(async (tx) => {
    const old = id ? await environmentOf(tx, project.id, id) : null;
    const box = SecretBox.fromEnv();
    const seal = (plain: string) => {
      if (!box) throw new ServiceUnavailableException('secrets need TRACE_SECRET_KEY to be set on the server');
      return box.seal(plain);
    };
    let variables: Variable[];
    let login: Login | null;
    try {
      variables = sealVariables(dto.variables ?? [], old?.variables ?? [], seal);
      login = sealLogin(dto.login, old?.login ?? null, seal, !!old && new URL(old.base_url).host !== new URL(dto.baseUrl.trim()).host);
    } catch (e) {
      throw e instanceof ServiceUnavailableException ? e : new BadRequestException((e as Error).message);
    }
    const values = [dto.name.trim(), dto.baseUrl.trim(), JSON.stringify(variables), ctx.actor, login && JSON.stringify(login)];
    try {
      const { rows } = old
        ? await tx.query<EnvironmentRow>(
            'UPDATE test_environments SET name = $2, base_url = $3, variables = $4, updated_by = $5, login = $6, updated_at = now() WHERE id = $1 RETURNING *', [old.id, ...values],
          )
        : await tx.query<EnvironmentRow>(
            'INSERT INTO test_environments (project_id, name, base_url, variables, created_by, updated_by, login) VALUES ($1, $2, $3, $4, $5, $5, $6) RETURNING *', [project.id, ...values],
          );
      await recordHistory(tx, {
        projectId: project.id, entityType: 'test_environment', entityId: rows[0].id, actor: ctx.actor, action: old ? 'updated' : 'created',
        changes: { name: rows[0].name, baseUrl: rows[0].base_url, variables: variables.map((v) => v.name), login: login?.user ?? null },
      });
      return present(rows[0]);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictException(`there is already an environment named "${dto.name.trim()}"`);
      throw err;
    }
  });
}

export async function deleteEnvironment(db: DbService, ctx: RequestContext, key: string, id: string) {
  const project = await projectByKey(db, ctx.workspaceId, key);
  return db.tx(async (tx) => {
    const old = await environmentOf(tx, project.id, id);
    await tx.query('DELETE FROM test_environments WHERE id = $1', [id]);
    await recordHistory(tx, {
      projectId: project.id, entityType: 'test_environment', entityId: id, actor: ctx.actor, action: 'deleted', changes: { name: old.name },
    });
    return { deleted: id };
  });
}

/** Opens the named variables for a runner. `secrets` says which must not show up in what it reports. */
export function openVariables(variables: Variable[], names: string[]): { values: Record<string, string>; secrets: string[] } {
  const values: Record<string, string> = {};
  const secrets: string[] = [];
  const box = SecretBox.fromEnv();
  for (const v of variables) {
    if (!names.includes(v.name)) continue;
    if (v.sealed) {
      if (!box) throw new ServiceUnavailableException('secrets need TRACE_SECRET_KEY to be set on the server');
      values[v.name] = box.open(v.sealed);
      secrets.push(v.name);
    } else values[v.name] = v.value ?? '';
  }
  return { values, secrets };
}

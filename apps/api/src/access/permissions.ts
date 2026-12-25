import { SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

/** What a project role can allow, in the order Project settings lists them. */
export const PERMISSIONS = [
  'browse',
  'create_items',
  'edit_items',
  'transition_items',
  'manage_releases',
  'manage_plan',
  'manage_tests',
  'approve_tests',
  'manage_runs',
  'execute_tests',
  'administer',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const PERMISSION_INFO: Record<Permission, { label: string; group: 'Project' | 'Work items' | 'Tests'; help: string }> = {
  browse: { label: 'Browse project', group: 'Project', help: 'See the project, its work items, tests and reports.' },
  administer: { label: 'Administer project', group: 'Project', help: 'Change access, workflow, issue types, components, boards and imports.' },
  manage_releases: { label: 'Manage releases and sprints', group: 'Project', help: 'Add releases (milestones) and sprints.' },
  manage_plan: { label: 'Manage the project plan', group: 'Project', help: 'See and change the budget, decide change requests, save baselines and tailor the plan.' },
  create_items: { label: 'Create work items', group: 'Work items', help: 'Create epics, stories, tasks, subtasks and bugs.' },
  edit_items: { label: 'Edit work items', group: 'Work items', help: 'Change fields, assignees, criteria and links, and claim items.' },
  transition_items: { label: 'Transition work items', group: 'Work items', help: 'Move items from one status to another.' },
  manage_tests: { label: 'Write test cases', group: 'Tests', help: 'Create and edit test cases and map them to stories and criteria.' },
  approve_tests: { label: 'Approve test cases', group: 'Tests', help: 'Review test cases and approve or send them back.' },
  manage_runs: { label: 'Manage test runs', group: 'Tests', help: 'Add, assign and close test runs.' },
  execute_tests: { label: 'Execute tests', group: 'Tests', help: 'Record results in a run and file bugs from failures.' },
};

/** The permissions a request needs: fixed, or worked out from the request (such as its body). */
export type Needs = Permission | Permission[] | ((req: Request) => Permission[]);

/** How a person gets into a project, or why they don't. The first that applies decides. */
export type AccessVia = 'owner' | 'blocked' | 'ended' | 'person' | 'group' | 'everyone' | 'none';

export const NEEDS = 'trace:project-permission';
export const PROJECT_FROM = 'trace:project-from';

/** The project permission a route needs. Without it: `browse` for reads, `edit_items` for writes. */
export const Perm = (needs: Needs) => SetMetadata(NEEDS, needs);

/**
 * How to find the project of a route that names no project key or ref, by a lookup on one of
 * its uuid params. Each query takes the id as `$1` and returns the project's `key`.
 */
export const PROJECT_LOOKUPS = {
  release: 'SELECT p.key FROM releases r JOIN projects p ON p.id = r.project_id WHERE r.id = $1',
  criterion: `SELECT p.key FROM acceptance_criteria c JOIN work_items w ON w.id = c.work_item_id
              JOIN projects p ON p.id = w.project_id WHERE c.id = $1`,
  draft: 'SELECT p.key FROM ai_drafts d JOIN projects p ON p.id = d.project_id WHERE d.id = $1',
  ai_call: 'SELECT p.key FROM ai_calls c JOIN projects p ON p.id = c.project_id WHERE c.id = $1',
  charter: 'SELECT p.key FROM test_charters c JOIN projects p ON p.id = c.project_id WHERE c.id = $1',
} as const;
export type ProjectLookup = keyof typeof PROJECT_LOOKUPS;

export const ProjectFrom = (lookup: ProjectLookup, param = 'id') => SetMetadata(PROJECT_FROM, { lookup, param });

const REF = /^([A-Z][A-Z0-9]{1,9})-(?:(?:TC|RUN|PLAN)-)?\d+$/;

/** The project keys a route names in its params: `:key`, or the prefix of `:ref`, `:caseRef` or `:itemRef`. */
export function projectKeysOf(params: Record<string, string | undefined>): string[] {
  const keys = new Set<string>();
  if (params.key) keys.add(params.key.toUpperCase());
  for (const name of ['ref', 'caseRef', 'itemRef']) {
    const m = params[name] && REF.exec(params[name]!.toUpperCase());
    if (m) keys.add(m[1]);
  }
  return [...keys];
}

/** Resolves what a route needs into a list of permissions. */
export function needed(needs: Needs | undefined, req: Request): Permission[] {
  if (!needs) return [req.method === 'GET' ? 'browse' : 'edit_items'];
  if (typeof needs === 'function') return needs(req);
  return Array.isArray(needs) ? needs : [needs];
}

/** A work item edit: moving it needs Transition, other fields need Edit. */
export const itemUpdateNeeds = (req: Request): Permission[] => updateNeeds((req.body ?? {}) as Record<string, unknown>);

export function updateNeeds(body: Record<string, unknown>): Permission[] {
  const moves = 'status' in body || 'state' in body;
  // A note, and a resolution given with a move, are part of the move.
  const moveKeys = new Set(['status', 'state', 'note', ...(moves ? ['resolution'] : [])]);
  const edits = Object.keys(body).some((k) => !moveKeys.has(k));
  return [...(moves ? ['transition_items' as const] : []), ...(edits || !moves ? ['edit_items' as const] : [])];
}

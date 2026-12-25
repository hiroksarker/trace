import type { Queryable } from '../db/db.service.js';

/** Records one change in the history table, inside the caller's transaction. */
export async function recordHistory(
  db: Queryable,
  entry: {
    projectId: string;
    entityType: string;
    entityId: string;
    actor: string;
    action: string;
    changes?: Record<string, unknown>;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO history (project_id, entity_type, entity_id, actor, action, changes)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [entry.projectId, entry.entityType, entry.entityId, entry.actor, entry.action, entry.changes ?? {}],
  );
}

/** Field-by-field diff of the keys present in `patch`. */
export function diff(
  before: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const [key, to] of Object.entries(patch)) {
    if (to === undefined) continue;
    const from = before[key] ?? null;
    const same = typeof to === 'object' && to !== null ? JSON.stringify(from) === JSON.stringify(to) : from === to;
    if (!same) out[key] = { from, to };
  }
  return out;
}

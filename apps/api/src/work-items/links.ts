import { BadRequestException, NotFoundException } from '@nestjs/common';
import { accessFor } from '../access/access.guard.js';
import type { RequestContext } from '../common/context.js';
import { parseRef } from '../common/refs.js';
import type { DbService, Queryable } from '../db/db.service.js';

/** Jira's issue link types: each reads one way from the source and the other way from the target. */
export const LINK_TYPES = {
  blocks: { outward: 'blocks', inward: 'is blocked by' },
  relates: { outward: 'relates to', inward: 'relates to' },
  duplicates: { outward: 'duplicates', inward: 'is duplicated by' },
  clones: { outward: 'clones', inward: 'is cloned by' },
  causes: { outward: 'causes', inward: 'is caused by' },
  found_in: { outward: 'was found in', inward: 'has bug' },
} as const;
export type LinkType = keyof typeof LINK_TYPES;

/** Every label a person can pick, such as "is blocked by", with the type and which end the item is. */
export const LINK_LABELS: { label: string; type: LinkType; outward: boolean }[] = Object.entries(LINK_TYPES).flatMap(([type, l]) =>
  l.outward === l.inward
    ? [{ label: l.outward, type: type as LinkType, outward: true }]
    : [
        { label: l.outward, type: type as LinkType, outward: true },
        { label: l.inward, type: type as LinkType, outward: false },
      ],
);

/** Reads "is blocked by" or "blocks" (any case) into a link type and direction. */
export function parseLinkLabel(label: string): { type: LinkType; outward: boolean } {
  const want = label.trim().toLowerCase().replace(/_/g, ' ');
  const hit = LINK_LABELS.find((l) => l.label === want || (l.outward && l.type === want.replace(/ /g, '_')));
  if (!hit) throw new BadRequestException(`"${label}" is not a link type; use one of: ${LINK_LABELS.map((l) => l.label).join(', ')}`);
  return { type: hit.type, outward: hit.outward };
}

/** An item's links, each from its point of view, grouped in Jira's order. */
export async function linksOf(db: Queryable, itemId: string) {
  const { rows } = await db.query(
    `SELECT l.id, l.link_type, l.source_id = $1 AS outward, p.key || '-' || o.number AS ref, o.title, o.status, o.type,
            (SELECT ws.name FROM workflow_states ws WHERE ws.id = o.state_id) AS state,
            (SELECT it.name FROM item_types it WHERE it.id = o.item_type_id) AS issue_type,
            o.priority, o.state_id, (SELECT COALESCE(NULLIF(u.name, ''), u.email) FROM users u WHERE u.id = o.assignee_id) AS assignee,
            l.created_by, l.created_at
     FROM work_item_links l
     JOIN work_items o ON o.id = CASE WHEN l.source_id = $1 THEN l.target_id ELSE l.source_id END
     JOIN projects p ON p.id = o.project_id
     WHERE $1 IN (l.source_id, l.target_id)
     ORDER BY l.link_type, l.created_at`,
    [itemId],
  );
  return rows.map((r) => ({
    ...r,
    label: r.outward ? LINK_TYPES[r.link_type as LinkType].outward : LINK_TYPES[r.link_type as LinkType].inward,
  }));
}

/** Finds an item the caller may link to: in the same workspace, in a project they can browse. */
export async function linkTarget(db: DbService, ctx: RequestContext, ref: string): Promise<{ id: string; type: string }> {
  const { key, number } = parseRef('item', ref);
  const access = await accessFor(db, ctx.workspaceId, ctx.userId, key);
  if (!access?.permissions.includes('browse')) throw new NotFoundException(`${ref} not found`);
  const { rows } = await db.query(
    `SELECT w.id, w.type FROM work_items w JOIN projects p ON p.id = w.project_id
     WHERE p.workspace_id = $1 AND p.key = $2 AND w.number = $3`,
    [ctx.workspaceId, key, number],
  );
  if (!rows[0]) throw new NotFoundException(`${ref} not found`);
  return rows[0];
}

/**
 * Jira's hierarchy: an initiative (a type above epics) holds epics; an epic sits at the top otherwise; stories, tasks and bugs go under an epic; subtasks
 * go under a story, task or bug. Trace also lets a bug sit under the story it was found in.
 * Returns why `child` can't go under `parent`, or null when it can.
 */
export function hierarchyProblem(
  child: { type: string; subtask: boolean; typeName: string; top?: boolean },
  parent: { ref: string; type: string; subtask: boolean; top?: boolean },
): string | null {
  if (parent.subtask) return `${parent.ref} is a subtask, and a subtask can't have items under it`;
  // A type above epics, such as Initiative, holds epics and sits at the top itself.
  if (child.top) return `a ${child.typeName} sits at the top and has no parent`;
  if (parent.top) return child.type === 'epic' ? null : `only epics go under ${parent.ref}`;
  if (child.type === 'epic') return 'an epic sits at the top and has no parent';
  if (child.subtask) return parent.type === 'epic' ? `a ${child.typeName} goes under a story, task or bug, not an epic` : null;
  if (parent.type === 'epic') return null;
  if (child.type === 'bug') return null; // a bug found in a story
  return `a ${child.typeName} goes under an epic; to tie it to ${parent.ref}, link them instead`;
}

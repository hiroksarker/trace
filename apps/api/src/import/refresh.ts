/**
 * Keeping a copied Jira issue up to date. Each field is compared three ways: Jira's value
 * now, the value Trace copied last time (the snapshot), and the item's value in Trace now.
 * A field Jira changed takes Jira's value, unless someone changed it in Trace since the
 * copy: then Trace's value stays and the field is reported as kept.
 */
export const SYNCED_FIELDS = [
  'title', 'description', 'status', 'type', 'priority', 'severity', 'assignee', 'release', 'sprint', 'labels', 'components', 'parent', 'points',
] as const;
export type SyncedField = (typeof SYNCED_FIELDS)[number];
export type FieldValues = Record<SyncedField, unknown>;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Which fields to take from Jira and which Trace edits to keep. `base` is the snapshot from
 * the last copy; without one (issues copied before snapshots existed), `editedInTrace` names
 * the fields people changed in Trace, from the item's history.
 */
export function decide(
  jira: FieldValues, trace: FieldValues, base: Partial<FieldValues> | null, editedInTrace: Set<SyncedField>,
): { apply: SyncedField[]; kept: SyncedField[] } {
  const apply: SyncedField[] = [];
  const kept: SyncedField[] = [];
  for (const f of SYNCED_FIELDS) {
    if (jira[f] === undefined) continue; // the source doesn't have the field
    if (same(jira[f], trace[f])) continue;
    if (base) {
      if (same(jira[f], base[f])) continue; // Jira didn't change it; a Trace edit stands
      if (same(trace[f], base[f])) apply.push(f);
      else kept.push(f);
    } else if (editedInTrace.has(f)) kept.push(f);
    else apply.push(f);
  }
  return { apply, kept };
}

/** The synced field a history change key belongs to, for items copied before snapshots. */
const HISTORY_FIELDS: Record<string, SyncedField> = {
  title: 'title', description: 'description', status: 'status', state: 'status', type: 'type', issue_type: 'type',
  priority: 'priority', severity: 'severity', assignee_id: 'assignee', assignee: 'assignee', release_id: 'release',
  release: 'release', sprint_id: 'sprint', sprint: 'sprint', labels: 'labels', components: 'components',
  parent_id: 'parent', parent: 'parent', story_points: 'points',
};

export function editedFields(changeKeys: string[]): Set<SyncedField> {
  return new Set(changeKeys.flatMap((k) => (HISTORY_FIELDS[k] ? [HISTORY_FIELDS[k]] : [])));
}

/** "FJ-1010" is after "FJ-998": Jira keys compare by project, then number. */
export function laterKey(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  const [pa, na] = [a.replace(/-\d+$/, ''), Number(a.split('-').pop())];
  const [pb, nb] = [b.replace(/-\d+$/, ''), Number(b.split('-').pop())];
  if (pa !== pb) return pa > pb ? a : b;
  return na >= nb ? a : b;
}

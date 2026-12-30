import { tr } from '../i18n';
import type { WorkItem } from '../api';

/** How the board can be cut into rows, as Jira's swimlanes. */
export const GROUPINGS = [
  { id: '', label: tr('No rows') },
  { id: 'assignee', label: tr('Rows by assignee') },
  { id: 'epic', label: tr('Rows by epic') },
  { id: 'priority', label: tr('Rows by priority') },
] as const;
export type Grouping = (typeof GROUPINGS)[number]['id'];
export const isGrouping = (v: string | null): v is Grouping => GROUPINGS.some((g) => g.id === v);

export interface BoardRow {
  /** The assignee's id, the epic's key or the priority; '' for work with none. */
  id: string;
  name: string;
  items: WorkItem[];
}

const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'];
const keyOf = (i: WorkItem, by: Grouping): string =>
  by === 'assignee' ? (i.assignee_id ?? '') : by === 'epic' ? (i.epic?.ref ?? '') : by === 'priority' ? i.priority || 'none' : '';

/** The board's rows: people A to Z, epics by key, priorities from the top, and work with none of it last. */
export function boardRows(items: WorkItem[], by: Grouping, people: { id: string; name: string }[]): BoardRow[] {
  const groups = new Map<string, WorkItem[]>();
  for (const i of items) {
    const k = keyOf(i, by);
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const names = new Map(people.map((p) => [p.id, p.name]));
  const name = (id: string, list: WorkItem[]) => {
    if (by === 'assignee') return id ? (names.get(id) ?? list[0].assignee ?? tr('Someone who left')) : tr('Unassigned');
    if (by === 'epic') return id ? list[0].epic!.title : tr('No epic');
    return tr(id === 'none' ? 'No priority' : id[0].toUpperCase() + id.slice(1));
  };
  const last = (id: string) => (id === '' ? 1 : 0);
  return [...groups]
    .map(([id, list]) => ({ id, name: name(id, list), items: list }))
    .sort((a, b) =>
      by === 'priority'
        ? PRIORITIES.indexOf(a.id) - PRIORITIES.indexOf(b.id)
        : last(a.id) - last(b.id) || (by === 'epic' ? a.id.localeCompare(b.id, undefined, { numeric: true }) : a.name.localeCompare(b.name)),
    );
}

/** What dropping a card in a row changes, besides its status; null when nothing. */
export function rowChange(item: WorkItem, by: Grouping, row: string): { assigneeId?: string | null; parentRef?: string | null; priority?: string } | null {
  if (!by || keyOf(item, by) === row) return null;
  if (by === 'assignee') return { assigneeId: row || null };
  if (by === 'priority') return { priority: row };
  // A subtask belongs to its story, which is what sits under an epic.
  return item.subtask ? null : { parentRef: row || null };
}

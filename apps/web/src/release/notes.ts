import { tr } from '../i18n';
import type { ReleaseItem } from '../api';

/** The heading an item goes under in release notes. */
export function notesGroup(i: Pick<ReleaseItem, 'type' | 'issue_type'>): string {
  if (i.type === 'bug') return tr('Fixed');
  if (i.type === 'story' || i.type === 'epic') return tr('New');
  return tr('Other changes');
}

const GROUPS = [tr('New'), tr('Fixed'), tr('Other changes')];

/** Characters that would turn part of a title into Markdown. */
const plain = (s: string) => s.replace(/([\\`*_[\]<>|])/g, '\\$1');

/** Release notes in Markdown, by kind of change. Subtasks are left out: their parents say it. */
export function releaseNotes(items: ReleaseItem[], opts: { doneOnly: boolean; keys: boolean }): string {
  const shown = items.filter((i) => !i.subtask && (!opts.doneOnly || i.category === 'done'));
  const parts = GROUPS.flatMap((g) => {
    const list = shown.filter((i) => notesGroup(i) === g);
    return list.length ? [`## ${g}\n\n${list.map((i) => `- ${plain(i.title)}${opts.keys ? ` (${i.ref})` : ''}`).join('\n')}`] : [];
  });
  return parts.join('\n\n');
}

export type SortBy = 'created' | 'key' | 'priority' | 'status' | 'assignee' | 'updated';

const PRIORITY = ['urgent', 'high', 'medium', 'low', 'none'];
const CATEGORY = ['todo', 'in_progress', 'done'];
const number = (ref: string) => Number(ref.split('-').pop());

export interface ItemFilter { text: string; epics: string[]; categories: string[]; people: string[] }

/** The items a filter lets in, sorted. "none" stands for no epic or no assignee. */
export function pickItems(items: ReleaseItem[], f: ItemFilter, sort: SortBy, descending: boolean): ReleaseItem[] {
  const text = f.text.trim().toLowerCase();
  const has = (list: string[], v: string | null | undefined) => !list.length || list.includes(v ?? 'none');
  const by: Record<SortBy, (a: ReleaseItem, b: ReleaseItem) => number> = {
    created: (a, b) => a.created_at.localeCompare(b.created_at),
    updated: (a, b) => a.updated_at.localeCompare(b.updated_at),
    key: () => 0,
    priority: (a, b) => PRIORITY.indexOf(a.priority) - PRIORITY.indexOf(b.priority),
    status: (a, b) => CATEGORY.indexOf(a.category) - CATEGORY.indexOf(b.category) || a.state.localeCompare(b.state),
    // Nobody comes last, whichever way it goes.
    assignee: (a, b) => (a.assignee ?? '\uffff').localeCompare(b.assignee ?? '\uffff'),
  };
  const way = descending ? -1 : 1;
  return items
    .filter((i) =>
      (!text || i.title.toLowerCase().includes(text) || i.ref.toLowerCase().includes(text))
      && has(f.epics, i.epic?.ref) && has(f.categories, i.category) && has(f.people, i.assignee_id))
    .sort((a, b) => way * (by[sort](a, b) || number(a.ref) - number(b.ref)));
}

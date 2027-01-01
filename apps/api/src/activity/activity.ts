/** Rules for a ticket's comments, work log and history that need no database. */

/** Emoji people can react with, in the order the picker shows them. */
export const REACTIONS = ['👍', '❤️', '🎉', '😄', '👀', '✅', '🙏', '🚀', '😮', '😢'] as const;

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_FILES = 200;

const MENTION = /@\[([^\]\n]{1,200})\]\(user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

/** The people a text mentions, written `@[Name](user:ID)`, each once. */
export function mentionsIn(text: string): string[] {
  return [...new Set([...text.matchAll(MENTION)].map((m) => m[2].toLowerCase()))];
}

/** The start of a comment as one plain line, for notifications. */
export function excerpt(text: string, max = 140): string {
  const plain = text
    .replace(MENTION, '@$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[picture]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    // A table reads as its cells, without its ruling.
    .replace(/^[ \t]*\|?[ \t:|-]*-{2,}[ \t:|-]*$/gm, '')
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_, row: string) => row.split('|').map((c) => c.trim()).filter(Boolean).join(', '))
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/^\s*\[[ x]\]\s+/gim, '')
    .replace(/^\s*\[!\w+\]\s*$/gm, '')
    .replace(/(\*\*|__|~~|==|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = [...plain];
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : plain;
}

/** Jira's working time: a day is 8 hours and a week 5 days. */
const UNIT: Record<string, number> = { w: 5 * 8 * 60, d: 8 * 60, h: 60, m: 1 };

/** Reads "2h 30m", "1d", "1.5h" or "45m" as minutes; null when it isn't a duration above zero. */
export function parseDuration(text: string): number | null {
  const parts = text.trim().toLowerCase().match(/^(?:\d+(?:\.\d+)?\s*[wdhm]\s*)+$/) ? [...text.toLowerCase().matchAll(/(\d+(?:\.\d+)?)\s*([wdhm])/g)] : [];
  const minutes = Math.round(parts.reduce((n, [, v, u]) => n + Number(v) * UNIT[u], 0));
  return minutes > 0 ? minutes : null;
}

/** 510 minutes as "1d 30m". */
export function formatDuration(minutes: number): string {
  let left = Math.round(minutes);
  const out: string[] = [];
  for (const [u, size] of Object.entries(UNIT)) {
    const n = Math.floor(left / size);
    if (n) out.push(`${n}${u}`);
    left -= n * size;
  }
  return out.join(' ') || '0m';
}

/** A file's own name, without folders or control characters. */
export function cleanFileName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e]/g, '').trim();
  return [...base].slice(-200).join('') || 'file';
}

export interface HistoryRow {
  id?: string;
  actor: string;
  action: string;
  changes: Record<string, unknown>;
  at: string | Date;
}

export interface HistoryChange {
  field: string;
  /** How to draw the values: a status lozenge, a person, or plain text. */
  kind: 'status' | 'person' | 'text';
  from: string | null;
  to: string | null;
}

export interface HistoryEntry {
  id: string | null;
  /** Whether this change can be set back to what it was before. */
  undoable: boolean;
  actor: string;
  at: string | Date;
  /** What happened, after the person's name, when it isn't a change of fields: "created the ticket". */
  text: string | null;
  changes: HistoryChange[];
  /** Why, when the move asked for a note. */
  note: string | null;
}

const LABELS: Record<string, string> = {
  assignee_id: 'Assignee', qa_assignee_id: 'QA assignee', reporter_id: 'Reporter', sprint_id: 'Sprint', release_id: 'Fix version',
  parent_id: 'Parent', due_date: 'Due date', start_date: 'Start date', story_points: 'Story points', issue_type: 'Type', state: 'Status',
  status: 'Status', estimate_minutes: 'Original estimate', links: 'Link', claimed_by: 'Claimed by', release: 'Fix version',
};
const PEOPLE = new Set(['assignee_id', 'qa_assignee_id', 'reporter_id', 'assignee']);
const TEXTS: Record<string, string> = {
  created: 'created the ticket', imported: 'imported the ticket', claimed: 'claimed the ticket', released: 'released the ticket',
  unlinked: 'removed a link', criterion_added: 'added an acceptance criterion', coverage_linked: 'linked a test to a criterion',
  attachment_added: 'added an attachment', attachment_removed: 'removed an attachment', work_logged: 'logged work', work_removed: 'removed logged work',
  code_summarized: 'summarised the code changes', ai_tests_drafted: 'drafted tests with AI', ai_tests_designed: 'designed tests with AI', test_design_edited: 'changed the test design',
};

/** Shown as comments, or only there to send a notification. */
export const NOT_HISTORY = ['commented', 'comment_edited', 'mentioned'];

const isDiff = (v: unknown): v is { from: unknown; to: unknown } => !!v && typeof v === 'object' && !Array.isArray(v) && ('from' in v || 'to' in v);

/** Every id a ticket's history mentions, to look up what each is called. */
export function idsIn(rows: HistoryRow[]): string[] {
  const ids = new Set<string>();
  for (const r of rows) for (const v of Object.values(r.changes ?? {})) {
    if (isDiff(v)) for (const x of [v.from, v.to]) if (typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(x)) ids.add(x);
  }
  return [...ids];
}

/** An edit that sets back what a change did, in the words of an item update. `parentId` still needs its ref. */
export interface Undo {
  edit: Record<string, unknown>;
  parentId?: string | null;
}

/** Fields an edit takes under another name. The rest that can be set back are in `undoOf`. */
const EDIT_NAMES: Record<string, string> = {
  title: 'title', priority: 'priority', assignee_id: 'assigneeId', qa_assignee_id: 'qaAssigneeId', reporter_id: 'reporterId',
  sprint_id: 'sprintId', release_id: 'releaseId', start_date: 'startDate', due_date: 'dueDate', story_points: 'storyPoints',
  state: 'state', issue_type: 'issueType', severity: 'severity', resolution: 'resolution',
};
/** An edit can't empty these. */
const NEVER_EMPTY = new Set(['title', 'priority', 'state', 'issue_type', 'severity']);

/**
 * The edit that takes a change back, or null when it can't be: something was added, removed or logged, or it
 * touched a field an edit can't set. All of a change goes back or none of it.
 */
export function undoOf(row: HistoryRow, personFields: Set<string> = new Set()): Undo | null {
  if (row.action !== 'updated') return null;
  const all = row.changes ?? {};
  // What follows from another field in the same change: Trace works it out again.
  const follows = (key: string) =>
    key === 'note' || (key === 'status' && 'state' in all) || (key === 'resolution' && 'state' in all) ||
    ((key === 'type' || key === 'severity') && 'issue_type' in all);
  const undo: Undo = { edit: {} };
  const fields: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(all)) {
    if (follows(key)) continue;
    if (!isDiff(v)) return null;
    const from = v.from ?? null;
    const custom = /^field:(.*)$/s.exec(key)?.[1];
    if (custom !== undefined) {
      // History keeps a person by name, and two people can share one.
      if (personFields.has(custom)) return null;
      fields[custom] = from;
    } else if (key === 'description') undo.edit.description = from ?? '';
    else if (key === 'labels' || key === 'components') undo.edit[key] = from ?? [];
    else if (key === 'estimate_minutes') undo.edit.estimate = from === null ? null : `${from}m`;
    else if (key === 'parent_id') undo.parentId = from as string | null;
    else if (key in EDIT_NAMES && !(from === null && NEVER_EMPTY.has(key))) undo.edit[EDIT_NAMES[key]] = from;
    else return null;
  }
  if (Object.keys(fields).length) undo.edit.fields = fields;
  return Object.keys(undo.edit).length || undo.parentId !== undefined ? undo : null;
}

/** History rows the way Jira's History tab reads: who changed which field, from what to what. */
export function readHistory(rows: HistoryRow[], names: Map<string, string>, personFields: Set<string> = new Set()): HistoryEntry[] {
  return rows.filter((r) => !NOT_HISTORY.includes(r.action)).map((r) => {
    const all = r.changes ?? {};
    const show = (key: string, v: unknown): string | null => {
      if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return null;
      if (Array.isArray(v)) return v.map(String).join(', ');
      if (typeof v === 'object') return JSON.stringify(v);
      if (key === 'estimate_minutes') return formatDuration(Number(v));
      const s = String(v);
      if (names.has(s)) return names.get(s)!;
      if (key.endsWith('_id')) return '(removed)';
      return key === 'description' ? excerpt(s, 300) : s;
    };
    const changes = Object.entries(all).flatMap(([key, v]): HistoryChange[] => {
      if (!isDiff(v) || key === 'note') return [];
      // The project's own status and type names say it better than the stage and base type.
      if ((key === 'status' && 'state' in all) || (key === 'type' && 'issue_type' in all)) return [];
      const custom = /^(?:field|checklist):(.*)$/s.exec(key)?.[1];
      const label = custom ?? LABELS[key] ?? key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
      const kind = key === 'state' || key === 'status' ? 'status' : PEOPLE.has(key) || (custom && personFields.has(custom)) ? 'person' : 'text';
      return [{ field: label, kind, from: show(key, v.from), to: show(key, v.to) }];
    });
    const extra = r.action === 'work_logged' || r.action === 'work_removed'
      ? formatDuration(Number(all.minutes) || 0)
      : typeof all.file === 'string' ? all.file : r.action === 'criterion_added' && typeof all.text === 'string' ? all.text : null;
    const text = changes.length ? null : `${TEXTS[r.action] ?? r.action.replace(/_/g, ' ')}${extra ? `: ${extra}` : ''}`;
    const note = isDiff(all.note) && typeof all.note.to === 'string' ? all.note.to : null;
    return { id: r.id ?? null, undoable: !!r.id && !!undoOf(r, personFields), actor: r.actor, at: r.at, text, changes, note };
  });
}

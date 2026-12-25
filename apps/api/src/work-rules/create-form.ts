import type { Base } from '../issue-types/issue-types.service.js';
import type { FieldKind } from './work-rules.service.js';

/** Where the Create window shows a field: up front, under "More fields", or not at all. */
export const PLACES = ['main', 'more', 'hidden'] as const;
export type Place = (typeof PLACES)[number];
export type FieldValue = string | number | string[];

export interface FormField {
  /** A built-in field's name, or a custom field's id. */
  id: string;
  place: Place;
  required: boolean;
  default?: FieldValue;
}

/** Built-in fields the window can ask for besides the summary, in its usual order. */
export const FORM_BUILT_INS = {
  description: 'Description', status: 'Status', components: 'Components', priority: 'Priority', severity: 'Severity',
  links: 'Linked work items', assignee: 'Assignee', qa: 'QA assignee', parent: 'Parent', sprint: 'Sprint', release: 'Fix version',
  labels: 'Labels', points: 'Story points', criteria: 'Acceptance criteria', reporter: 'Reporter', start: 'Start date', due: 'Due date',
  estimate: 'Original estimate', attachments: 'Attachments',
} as const;
export type FormBuiltIn = keyof typeof FORM_BUILT_INS;
const BUILT_IN_IDS = Object.keys(FORM_BUILT_INS) as FormBuiltIn[];
const USUALLY_MORE = new Set<string>(['criteria', 'reporter', 'start', 'due', 'estimate']);

export interface FormType { id: string; base: Base; subtask: boolean }

/** Whether a built-in field means anything on this kind of item. */
export function applies(id: FormBuiltIn, type: Pick<FormType, 'base' | 'subtask'>): boolean {
  if (id === 'severity') return type.base === 'bug';
  if (id === 'sprint' || id === 'points') return !type.subtask && type.base !== 'epic';
  return true;
}

/**
 * The form of one issue type: what was saved, without fields that are gone or no longer apply,
 * and with fields added since under "More fields". With nothing saved, a form that suits any team.
 */
export function formFor(type: FormType, saved: FormField[] | null, custom: { id: string; item_types: string[] }[]): FormField[] {
  const builtIns = BUILT_IN_IDS.filter((id) => applies(id, type));
  const own = custom.filter((f) => !f.item_types.length || f.item_types.includes(type.id)).map((f) => f.id);
  const known = new Set<string>([...builtIns, ...own]);
  const out = (saved ?? []).filter((f) => known.has(f.id));
  const seen = new Set(out.map((f) => f.id));
  for (const id of [...builtIns, ...own]) {
    if (!seen.has(id)) out.push({ id, place: saved || USUALLY_MORE.has(id) ? 'more' : 'main', required: false });
  }
  // A subtask can't be made without its parent.
  return type.subtask ? out.map((f) => (f.id === 'parent' ? { ...f, place: 'main', required: true } : f)) : out;
}

// ---- Jira's create screens ----

/** A field of a Jira create screen, as issue/createmeta gives it. */
export interface JiraFormField {
  fieldId: string;
  name: string;
  required?: boolean;
  schema?: { type?: string; items?: string; system?: string; custom?: string };
  allowedValues?: { value?: string; name?: string; disabled?: boolean }[];
  hasDefaultValue?: boolean;
  defaultValue?: unknown;
}

const SYSTEM: Record<string, FormBuiltIn> = {
  description: 'description', components: 'components', priority: 'priority', assignee: 'assignee', reporter: 'reporter', labels: 'labels',
  fixVersions: 'release', issuelinks: 'links', parent: 'parent', duedate: 'due', timetracking: 'estimate', attachment: 'attachments',
};
const NAMED: Record<string, FormBuiltIn> = {
  sprint: 'sprint', 'epic link': 'parent', 'parent link': 'parent', 'start date': 'start', 'qa assignee': 'qa', 'story points': 'points',
  'story point estimate': 'points', severity: 'severity', 'acceptance criteria': 'criteria',
};
/** Always at the top of the window, so not part of the form. */
const FIXED = new Set(['summary', 'project', 'issuetype']);

const tidy = (s: string) => s.trim().replace(/\s+/g, ' ');

export type Mapped =
  | { to: 'built-in'; id: FormBuiltIn }
  | { to: 'custom'; name: string; kind: FieldKind; options: string[]; externalId: string }
  | { to: 'nothing'; fixed: boolean };

/** What a Jira field is in Trace: one of its built-in fields, a custom field, or nothing it can hold. */
export function mapJiraField(f: JiraFormField): Mapped {
  if (FIXED.has(f.fieldId)) return { to: 'nothing', fixed: true };
  const s = f.schema ?? {};
  const name = tidy(f.name).slice(0, 60);
  const builtIn = SYSTEM[f.fieldId] ?? (s.system ? undefined : NAMED[name.toLowerCase()]);
  if (builtIn) return { to: 'built-in', id: builtIn };
  // Of Jira's other system fields only Environment is one people write.
  if (!name || (s.system && f.fieldId !== 'environment')) return { to: 'nothing', fixed: false };
  const options = [...new Set((f.allowedValues ?? []).filter((v) => !v.disabled).map((v) => tidy(String(v.value ?? v.name ?? ''))).filter(Boolean))];
  const kind = ((): FieldKind | null => {
    if (s.type === 'option' || s.type === 'option-with-child') return options.length ? 'select' : null;
    if (s.type === 'array') return s.items === 'option' ? (options.length ? 'multi' : null) : s.items === 'user' ? 'user' : s.items === 'string' ? 'text' : null;
    if (s.type === 'user') return 'user';
    if (s.type === 'number') return 'number';
    if (s.type === 'date' || s.type === 'datetime') return 'date';
    if (s.type === 'string') return s.custom?.endsWith(':url') ? 'url' : s.custom?.endsWith(':textarea') || s.system ? 'long' : 'text';
    return null;
  })();
  return kind
    ? { to: 'custom', name, kind, options: kind === 'select' || kind === 'multi' ? options : [], externalId: f.fieldId }
    : { to: 'nothing', fixed: false };
}

const JIRA_PRIORITY: Record<string, string> = { highest: 'urgent', high: 'high', medium: 'medium', low: 'low', lowest: 'low' };

/** A Jira default as Trace's value: an option's text, several options' texts, or plain text, a number or a day. */
export function jiraDefault(id: string, v: unknown): FieldValue | undefined {
  const one = (x: unknown): string | number | undefined => {
    if (typeof x === 'number' || typeof x === 'string') return x;
    const o = (x ?? {}) as { value?: unknown; name?: unknown };
    const t = o.value ?? o.name;
    return typeof t === 'string' ? tidy(t) : undefined;
  };
  if (Array.isArray(v)) {
    const list = v.map(one).filter((x) => x !== undefined).map(String);
    return list.length ? list : undefined;
  }
  const x = one(v);
  return id === 'priority' ? JIRA_PRIORITY[String(x).toLowerCase()] : x === '' ? undefined : x;
}

/** Jira doesn't say how a screen is ordered, so fields follow the order teams usually keep; others come after these. */
const ORDER = [
  'description', 'status', 'components', 'priority', 'severity', 'triage', 'regression', 'feature flag', 'links', 'partner', 'product type',
  'repro rate', 'user persona', 'go live blocker?', 'assignee', 'pm owner', 'flagged', 'environment', 'customer request', 'planning quarter',
  'uat assignee', 'adjusted story points', 'qa estimation', 'projected uat completion time', 'prod due date for partner', 'pod name',
];
/** Optional fields most tickets are created without. */
const RARELY = new Set([
  'qa', 'parent', 'sprint', 'release', 'labels', 'points', 'criteria', 'reporter', 'start', 'due', 'estimate', 'qa handover date', 'design link', 'assigned em',
]);

/** Orders the fields of a copied screen and folds away the optional ones people rarely fill at the start. */
export function arrange(fields: (Omit<FormField, 'place'> & { name: string })[]): FormField[] {
  const key = (f: { id: string; name: string }) => (f.id in FORM_BUILT_INS ? f.id : f.name.toLowerCase());
  const rank = (f: { id: string; name: string }) => {
    const i = ORDER.indexOf(key(f));
    return f.id === 'attachments' ? 1000 : i < 0 ? 500 : i;
  };
  return fields
    .map((f, i) => ({ f, i }))
    .sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i)
    .map(({ f }) => ({
      id: f.id, required: f.required, place: !f.required && RARELY.has(key(f)) ? 'more' as const : 'main' as const,
      ...(f.default !== undefined ? { default: f.default } : {}),
    }));
}

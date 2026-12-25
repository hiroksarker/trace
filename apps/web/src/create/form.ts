import { tr } from '../i18n';
import type { CreateForm, CustomField, FormField, IssueType, ItemDraft, WorkflowState } from '../api';

export type Value = string | string[];

/** What someone has filled in. Only fields they touched are in `values`; the rest still have their starting value. */
export interface Draft {
  title: string;
  description: string;
  values: Record<string, Value>;
  links: { label: string; ref: string }[];
}
export const EMPTY: Draft = { title: '', description: '', values: {}, links: [] };

export const BUILT_IN: Record<string, { label: string; icon: string }> = {
  description: { label: tr('Description'), icon: 'doc' }, status: { label: tr('Status'), icon: 'progress' }, components: { label: tr('Components'), icon: 'apps' },
  priority: { label: tr('Priority'), icon: 'filter' }, severity: { label: tr('Severity'), icon: 'critical' }, links: { label: tr('Linked work items'), icon: 'link' },
  assignee: { label: tr('Assignee'), icon: 'user' }, qa: { label: 'QA assignee', icon: 'user' }, parent: { label: tr('Parent'), icon: 'epic' },
  sprint: { label: tr('Sprint'), icon: 'refresh' }, release: { label: tr('Fix version'), icon: 'open' }, labels: { label: tr('Labels'), icon: 'tag' },
  points: { label: tr('Story points'), icon: 'number' }, criteria: { label: tr('Acceptance criteria'), icon: 'check' }, reporter: { label: tr('Reporter'), icon: 'user' },
  start: { label: tr('Start date'), icon: 'calendar' }, due: { label: tr('Due date'), icon: 'calendar' }, estimate: { label: tr('Original estimate'), icon: 'clock' },
  attachments: { label: tr('Attachments'), icon: 'clip' },
};

const text = (v: unknown): Value => (Array.isArray(v) ? v.map(String) : v === undefined || v === null ? '' : String(v));
export const isEmpty = (v: Value | undefined) => (Array.isArray(v) ? !v.length : !v?.trim());

/** A field's value now: what was typed, or what it starts with. */
export function valueOf(draft: Draft, f: FormField): Value {
  if (f.id in draft.values) return draft.values[f.id];
  if (f.default !== undefined) return text(f.default);
  return f.id === 'priority' ? 'medium' : f.id === 'severity' ? 'major' : '';
}

/** The statuses a new item of this type can start in, in workflow order; the first is where it lands by itself. */
export function startStates(workflow: WorkflowState[], typeId: string): WorkflowState[] {
  return workflow.filter((s) => !s.side && s.stage !== 'done' && (!s.item_types.length || s.item_types.includes(typeId)));
}

/** The required fields still empty, in form order; `files` is how many files are attached. */
export function missing(form: CreateForm, draft: Draft, files: number): string[] {
  const out = draft.title.trim() ? [] : ['title'];
  for (const f of form.fields) {
    if (!f.required || f.place === 'hidden') continue;
    const empty = f.id === 'description' ? !draft.description.trim() : f.id === 'links' ? !draft.links.length
      : f.id === 'attachments' ? !files
        // These always have a value: the first status, or what the server gives.
        : f.id === 'status' || f.id === 'reporter' ? false : isEmpty(valueOf(draft, f));
    if (empty) out.push(f.id);
  }
  return out;
}

const lines = (v: Value) => (Array.isArray(v) ? v : v.split('\n').map((l) => l.trim()).filter(Boolean));

/** The draft as the API takes it. Fields the form doesn't show are never sent, even when they were filled in for another type. */
export function toItem(form: CreateForm, type: IssueType, draft: Draft, custom: CustomField[], states: WorkflowState[]): ItemDraft {
  const body: ItemDraft = { issueType: type.id, title: draft.title.trim() };
  const fields: NonNullable<ItemDraft['fields']> = {};
  for (const f of form.fields) {
    if (f.place === 'hidden') continue;
    if (f.id === 'description') {
      if (draft.description.trim()) body.description = draft.description.trim();
      continue;
    }
    const v = valueOf(draft, f);
    if (isEmpty(v)) continue;
    const one = Array.isArray(v) ? v[0] : v.trim();
    switch (f.id) {
      case 'status': if (states.some((s) => s.id === one)) body.state = one; break;
      case 'components': body.components = lines(v); break;
      case 'labels': body.labels = lines(v); break;
      case 'criteria': body.criteria = lines(v); break;
      case 'priority': body.priority = one; break;
      case 'severity': body.severity = one; break;
      case 'assignee': body.assigneeId = one; break;
      case 'qa': body.qaAssigneeId = one; break;
      case 'reporter': body.reporterId = one; break;
      case 'parent': body.parentRef = one; break;
      case 'sprint': body.sprintId = one; break;
      case 'release': body.releaseId = one; break;
      case 'points': body.storyPoints = Number(one); break;
      case 'start': body.startDate = one; break;
      case 'due': body.dueDate = one; break;
      case 'estimate': body.estimate = one; break;
      default: {
        const own = custom.find((c) => c.id === f.id);
        if (own) fields[f.id] = own.kind === 'multi' ? lines(v) : own.kind === 'number' ? Number(one) : one;
      }
    }
  }
  if (Object.keys(fields).length) body.fields = fields;
  return body;
}

/** Whether closing now would lose something. */
export const isDirty = (d: Draft, files: number) => !!(d.title.trim() || d.description.trim() || d.links.length || files || Object.values(d.values).some((v) => !isEmpty(v)));

/** An id for a file that isn't uploaded yet; crypto.randomUUID is missing on pages opened over plain http. */
export function tempId(): string {
  const hex = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
}

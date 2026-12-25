import { z } from 'zod';
import type { TraceEvent } from '../events/events.service.js';

/**
 * Automation rules, in the spirit of Jira Automation: a trigger (something happened,
 * or a schedule), an optional TQL condition the item must match, and up to five actions.
 *
 * Everything here is pure: parsing, matching an event to a trigger, and filling in
 * message templates. The service does the database work.
 */

/** Item fields a "changed" trigger can watch, as they appear in an update event's changes. */
export const WATCHABLE = [
  'status', 'state', 'assignee', 'priority', 'severity', 'labels', 'sprint', 'release',
  'title', 'description', 'components', 'issue_type', 'due_date', 'start_date',
] as const;

/** Event changes name some fields by column; rules use the plain name. */
const CHANGE_FIELD: Record<string, string> = {
  assignee_id: 'assignee', sprint_id: 'sprint', release_id: 'release',
};

export const STAGES = ['backlog', 'todo', 'in_progress', 'in_review', 'done'] as const;
const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'] as const;
const SEVERITIES = ['minor', 'major', 'critical'] as const;
const TYPES = ['epic', 'story', 'task', 'bug'] as const;

const Name = z.string().trim().min(1).max(80);
const Label = z.string().trim().min(1).max(100);
const Template = z.string().trim().min(1).max(1000);
const Tql = z.string().trim().max(2000);

export const TriggerSchema = z.discriminatedUnion('on', [
  z.strictObject({ on: z.literal('item.created') }),
  z.strictObject({ on: z.literal('item.changed'), fields: z.array(z.enum(WATCHABLE)).max(WATCHABLE.length).default([]) }),
  // `to` is a status name ("Ready for QA") or a stage (done); empty means any move.
  z.strictObject({ on: z.literal('item.transitioned'), to: z.string().trim().max(60).default('') }),
  z.strictObject({ on: z.literal('item.assigned') }),
  z.strictObject({ on: z.literal('item.claimed') }),
  z.strictObject({ on: z.literal('item.linked') }),
  z.strictObject({ on: z.literal('run.completed'), onlyFailed: z.boolean().default(true) }),
  z.strictObject({ on: z.literal('test.failed') }),
  // Checks the query on a timer; each matching item is acted on once per status it sits in.
  z.strictObject({ on: z.literal('schedule'), every: z.enum(['15m', 'hour', 'day']), query: Tql.min(3) }),
]);
export type Trigger = z.infer<typeof TriggerSchema>;

const SetFields = z
  .strictObject({
    state: z.string().trim().min(1).max(60).optional(),
    status: z.enum(STAGES).optional(),
    priority: z.enum(PRIORITIES).optional(),
    severity: z.enum(SEVERITIES).optional(),
    // An email of a member, "trigger" (who caused the event), or "unassigned".
    assignee: z.string().trim().min(1).max(200).optional(),
    addLabels: z.array(Label).max(10).optional(),
    removeLabels: z.array(Label).max(10).optional(),
  })
  .refine((f) => Object.values(f).some((v) => v !== undefined), 'set at least one field');

export const ActionSchema = z.discriminatedUnion('do', [
  z.strictObject({
    do: z.literal('set'),
    // The trigger item, or its parent (such as the story above a subtask).
    target: z.enum(['item', 'parent']).default('item'),
    // TQL the target must match for this action to run, such as `subtasksdone = true`.
    if: Tql.default(''),
    fields: SetFields,
    // Only move the item to a status later in the workflow, never back: a roll-up can't undo a later stage.
    forwardOnly: z.boolean().optional(),
  }),
  z.strictObject({
    do: z.literal('create'),
    type: z.enum(TYPES).default('task'),
    issueType: Name.optional(),
    title: Template.max(300),
    description: Template.max(4000).optional(),
    // Put the new item under the trigger item, such as a subtask or a bug under a story.
    underItem: z.boolean().default(false),
    priority: z.enum(PRIORITIES).optional(),
    severity: z.enum(SEVERITIES).optional(),
    labels: z.array(Label).max(10).optional(),
    assignee: z.string().trim().min(1).max(200).optional(),
  }),
  // Sends a message through one of the workspace's installed apps (Slack, Teams, a webhook, ...).
  z.strictObject({ do: z.literal('notify'), installId: z.uuid(), message: Template }),
]);
export type Action = z.infer<typeof ActionSchema>;

export const RuleSchema = z.strictObject({
  name: Name,
  description: z.string().trim().max(500).default(''),
  projects: z.array(z.string().trim().toUpperCase().min(1).max(20)).max(200).default([]),
  trigger: TriggerSchema,
  condition: Tql.default(''),
  actions: z.array(ActionSchema).min(1).max(5),
  enabled: z.boolean().default(true),
});
export type RuleInput = z.infer<typeof RuleSchema>;

/** Triggers about one work item; their actions may change it. */
export const ITEM_TRIGGERS = ['item.created', 'item.changed', 'item.transitioned', 'item.assigned', 'item.claimed', 'item.linked', 'schedule'];

/** Throws with a plain message when a valid-looking rule can't work. */
export function checkRule(rule: RuleInput): RuleInput {
  const onItem = ITEM_TRIGGERS.includes(rule.trigger.on);
  for (const a of rule.actions) {
    if (a.do === 'set' && !onItem) throw new Error(`"${triggerLabel(rule.trigger)}" has no item to change; use "create" or "notify"`);
    if (a.do === 'create' && a.underItem && !onItem) throw new Error(`"${triggerLabel(rule.trigger)}" has no item to put the new one under`);
  }
  if (rule.condition && !onItem) throw new Error('only rules about an item can have a TQL condition');
  return rule;
}

export function parseRule(raw: unknown): RuleInput {
  return checkRule(RuleSchema.parse(raw));
}

/** Whether an event fires a trigger. Schedules never fire from events. */
export function matchTrigger(trigger: Trigger, event: Pick<TraceEvent, 'type' | 'data'>): boolean {
  const data = (event.data ?? {}) as Record<string, any>;
  const changes = (data.changes ?? {}) as Record<string, { from: unknown; to: unknown }>;
  const changed = new Set(Object.keys(changes).map((k) => CHANGE_FIELD[k] ?? k));
  switch (trigger.on) {
    case 'item.created':
      return event.type === 'work_item.created' || event.type === 'defect.created';
    case 'item.changed':
      return event.type === 'work_item.updated' && (trigger.fields.length === 0 || trigger.fields.some((f) => changed.has(f)));
    case 'item.transitioned': {
      if (event.type !== 'work_item.updated' || !(changed.has('state') || changed.has('status'))) return false;
      if (!trigger.to) return true;
      const want = trigger.to.toLowerCase();
      const toState = String(changes.state?.to ?? '').toLowerCase();
      const toStage = String(changes.status?.to ?? '').toLowerCase();
      return toState === want || toStage === want.replace(/[\s-]/g, '_');
    }
    case 'item.assigned':
      return event.type === 'work_item.updated' && changed.has('assignee') && !!changes.assignee_id?.to;
    case 'item.claimed':
      return event.type === 'work_item.claimed';
    case 'item.linked':
      return event.type === 'work_item.linked';
    case 'run.completed': {
      if (event.type !== 'test_run.completed') return false;
      const failed = Number((data.counts ?? {}).failed ?? 0);
      return !trigger.onlyFailed || failed > 0 || (Array.isArray(data.failed) && data.failed.length > 0);
    }
    case 'test.failed':
      return event.type === 'test_result.failed';
    case 'schedule':
      return false;
  }
}

/** Event types any trigger listens to; others are ignored without a database read. */
export const TRIGGER_EVENTS = new Set([
  'work_item.created', 'defect.created', 'work_item.updated', 'work_item.claimed', 'work_item.linked',
  'test_run.completed', 'test_result.failed',
]);

/** Plain-English trigger, for lists and the run log. */
export function triggerLabel(t: Trigger): string {
  switch (t.on) {
    case 'item.created': return 'Item created';
    case 'item.changed': return t.fields.length ? `${t.fields.map((f) => f.replace(/_/g, ' ')).join(', ')} changed` : 'Item changed';
    case 'item.transitioned': return t.to ? `Moved to ${t.to}` : 'Status changed';
    case 'item.assigned': return 'Item assigned';
    case 'item.claimed': return 'Item claimed';
    case 'item.linked': return 'Pull request or commit linked';
    case 'run.completed': return t.onlyFailed ? 'Test run finished with failures' : 'Test run finished';
    case 'test.failed': return 'Test failed';
    case 'schedule': return `Every ${t.every === '15m' ? '15 minutes' : t.every}: ${t.query}`;
  }
}

export const EVERY_MS: Record<'15m' | 'hour' | 'day', number> = { '15m': 15 * 60e3, hour: 3600e3, day: 86400e3 };

/** Values a template can use, such as {{ref}} or {{failed}}. */
export type Vars = Record<string, string | number | null | undefined>;

/** Fills `{{name}}` from vars; unknown names stay as they are so mistakes are visible. */
export function fill(template: string, vars: Vars): string {
  return template.replace(/\{\{\s*([a-zA-Z_.]+)\s*\}\}/g, (whole, name: string) => {
    const v = vars[name];
    return v === undefined ? whole : v === null ? '' : String(v);
  });
}

export const TEMPLATE_VARS = ['ref', 'title', 'status', 'state', 'priority', 'severity', 'assignee', 'project', 'actor', 'rule', 'url', 'run', 'failed', 'case'];

/**
 * Ready-made rules, like Jira's rule library. `{{install}}` is replaced with an installed
 * app's id in the web app; rules that need one say so.
 */
export const LIBRARY: { id: string; group: string; summary: string; needsApp?: boolean; rule: Omit<RuleInput, 'enabled' | 'projects' | 'description'> }[] = [
  {
    id: 'close-parent',
    group: 'Work',
    summary: 'When the last subtask is done, move its parent to Done.',
    rule: {
      name: 'Close the parent when all subtasks are done',
      trigger: { on: 'item.transitioned', to: 'done' },
      condition: 'subtask = true',
      actions: [{ do: 'set', target: 'parent', if: 'subtasksdone = true AND status != done', fields: { status: 'done' } }],
    },
  },
  {
    id: 'rollup-dev-review',
    group: 'Workflow',
    summary: 'When every Dev Subtask of a story is done, move the story to "Ready for Dev Review" (never backwards).',
    rule: {
      name: 'Ready for dev review when dev subtasks are done',
      trigger: { on: 'item.transitioned', to: 'done' },
      condition: 'issuetype = "Dev Subtask"',
      actions: [{ do: 'set', target: 'parent', if: 'opensubtasks != "Dev Subtask"', fields: { state: 'Ready for Dev Review' }, forwardOnly: true }],
    },
  },
  {
    id: 'rollup-ready-em',
    group: 'Workflow',
    summary: 'When every QA Subtask is done and no bug is open, move the story to "Ready for EM" (never backwards).',
    rule: {
      name: 'Ready for EM when QA is done',
      trigger: { on: 'item.transitioned', to: 'done' },
      condition: 'issuetype = "QA Subtask"',
      actions: [{
        do: 'set', target: 'parent', if: 'opensubtasks != "QA Subtask" AND opensubtasks != "Bug-subtask" AND openbugs = false',
        fields: { state: 'Ready for EM' }, forwardOnly: true,
      }],
    },
  },
  {
    id: 'critical-urgent',
    group: 'Work',
    summary: 'A critical bug becomes urgent and gets the "hotfix" label.',
    rule: {
      name: 'Critical bugs are urgent',
      trigger: { on: 'item.created' },
      condition: 'type = bug AND severity = critical',
      actions: [{ do: 'set', target: 'item', if: '', fields: { priority: 'urgent', addLabels: ['hotfix'] } }],
    },
  },
  {
    id: 'start-on-assign',
    group: 'Work',
    summary: 'An item moves to In progress when someone is assigned it.',
    rule: {
      name: 'Start work when assigned',
      trigger: { on: 'item.assigned' },
      condition: 'status IN (backlog, todo)',
      actions: [{ do: 'set', target: 'item', if: '', fields: { status: 'in_progress' } }],
    },
  },
  {
    id: 'review-on-pr',
    group: 'Work',
    summary: 'A linked pull request moves the item to In review.',
    rule: {
      name: 'In review when a pull request is linked',
      trigger: { on: 'item.linked' },
      condition: 'status = in_progress',
      actions: [{ do: 'set', target: 'item', if: '', fields: { status: 'in_review' } }],
    },
  },
  {
    id: 'test-subtask',
    group: 'Testing',
    summary: 'Each new story gets a "Write tests" subtask.',
    rule: {
      name: 'Add a test subtask to new stories',
      trigger: { on: 'item.created' },
      condition: 'type = story',
      actions: [{ do: 'create', type: 'task', title: 'Write tests for {{ref}}: {{title}}', underItem: true, labels: ['testing'] }],
    },
  },
  {
    id: 'bug-on-failed-run',
    group: 'Testing',
    summary: 'A finished run with failures files one bug that lists them.',
    rule: {
      name: 'File a bug when a run fails',
      trigger: { on: 'run.completed', onlyFailed: true },
      condition: '',
      actions: [{
        do: 'create', type: 'bug', title: '{{run}} failed: {{failed}}', underItem: false, severity: 'major',
        description: 'Run {{run}} finished with failures: {{failed}}.\n\n{{url}}', labels: ['ci'],
      }],
    },
  },
  {
    id: 'sla-critical',
    group: 'SLA',
    summary: 'A critical bug nobody started in 4 hours is escalated.',
    rule: {
      name: 'SLA: start critical bugs within 4 hours',
      trigger: { on: 'schedule', every: '15m', query: 'type = bug AND severity = critical AND status IN (backlog, todo) AND created <= -4h' },
      condition: '',
      actions: [{ do: 'set', target: 'item', if: '', fields: { priority: 'urgent', addLabels: ['sla-breached'] } }],
    },
  },
  {
    id: 'sla-review',
    group: 'SLA',
    summary: 'Items waiting in review for 2 days get the "stale-review" label and a message.',
    needsApp: true,
    rule: {
      name: 'SLA: reviews waiting 2 days',
      trigger: { on: 'schedule', every: 'hour', query: 'status = in_review AND statuschanged <= -2d' },
      condition: '',
      actions: [
        { do: 'set', target: 'item', if: '', fields: { addLabels: ['stale-review'] } },
        { do: 'notify', installId: '{{install}}', message: '{{ref}} "{{title}}" has waited in review for 2 days ({{assignee}}). {{url}}' },
      ],
    },
  },
  {
    id: 'sla-overdue',
    group: 'SLA',
    summary: 'Open items past their due date get the "overdue" label.',
    rule: {
      name: 'SLA: label overdue items',
      trigger: { on: 'schedule', every: 'day', query: 'status != done AND due < -1d' },
      condition: '',
      actions: [{ do: 'set', target: 'item', if: '', fields: { addLabels: ['overdue'] } }],
    },
  },
  {
    id: 'notify-critical',
    group: 'Messages',
    summary: 'Tell a chat channel about every critical bug.',
    needsApp: true,
    rule: {
      name: 'Announce critical bugs',
      trigger: { on: 'item.created' },
      condition: 'type = bug AND severity = critical',
      actions: [{ do: 'notify', installId: '{{install}}', message: 'Critical bug {{ref}} "{{title}}" filed by {{actor}}. {{url}}' }],
    },
  },
];

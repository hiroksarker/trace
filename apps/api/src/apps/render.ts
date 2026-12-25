import { createHmac } from 'node:crypto';
import type { TraceEvent } from '../events/events.service.js';
import type { Format } from './catalog.js';

const str = (v: unknown) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const quote = (title: unknown) => (str(title) ? ` "${str(title)}"` : '');

const showValue = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return 'none';
  if (Array.isArray(v)) return v.length ? v.map(showValue).join(', ') : 'none';
  if (typeof v === 'object') return JSON.stringify(v);
  return str(v);
};
const FIELD: Record<string, string> = {
  state: 'status', assignee_id: 'assignee', story_points: 'points', start_date: 'start', due_date: 'due',
};

/** A one-line headline and an optional detail line for an event, in plain English. */
export function describe(e: Pick<TraceEvent, 'type' | 'ref' | 'actor' | 'data' | 'projectKey'>): { title: string; detail: string } {
  const d = e.data ?? {};
  const by = e.actor ? ` by ${e.actor}` : '';
  switch (e.type) {
    case 'automation.message':
      return { title: str(d.message), detail: d.rule ? `Automation rule: ${str(d.rule)}` : '' };
    case 'ping':
      return { title: 'Trace is connected', detail: 'This test message shows the app can reach this channel.' };
    case 'work_item.created':
      return { title: `${e.ref}${quote(d.title)} created${by}`, detail: '' };
    case 'defect.created':
      return { title: `Bug ${e.ref}${quote(d.title)} filed${by}`, detail: d.severity ? `Severity: ${str(d.severity)}` : '' };
    case 'work_item.updated': {
      const changes = (d.changes ?? {}) as Record<string, { from: unknown; to: unknown }>;
      const parts = Object.entries(changes)
        .slice(0, 4)
        .map(([k, c]) => {
          const name = FIELD[k] ?? k.replace(/_/g, ' ');
          // Ids mean nothing in a chat message; say what changed.
          return k.endsWith('_id') ? `${name} changed` : `${name}: ${showValue(c.from)} → ${showValue(c.to)}`;
        });
      return { title: `${e.ref}${quote(d.title)} changed${by}`, detail: parts.join('; ') };
    }
    case 'work_item.claimed':
      return { title: `${e.ref}${quote(d.title)} claimed${by}`, detail: '' };
    case 'work_item.released':
      return { title: `${e.ref}${quote(d.title)} released${by}`, detail: '' };
    case 'work_item.linked':
      return { title: `${e.ref} linked to ${str(d.title || d.url || 'code')}`, detail: str(d.url) };
    case 'test_run.completed': {
      const counts = (d.counts ?? {}) as Record<string, number>;
      const failed = (d.failed ?? []) as string[];
      const tally = Object.entries(counts).filter(([, n]) => n > 0).map(([s, n]) => `${n} ${s}`).join(', ');
      return {
        title: `${e.ref} finished: ${tally || `${str(d.total)} results`}`,
        detail: failed.length ? `Failed: ${failed.slice(0, 10).join(', ')}${failed.length > 10 ? ` and ${failed.length - 10} more` : ''}` : '',
      };
    }
    case 'test_result.failed':
    case 'test_result.blocked':
    case 'test_result.passed':
    case 'test_result.skipped':
    case 'test_result.untested': {
      const status = e.type.split('.')[1];
      return { title: `${str(d.caseRef)} ${status} in ${e.ref}${by}`, detail: str(d.message) };
    }
    case 'test_run.triaged':
      return { title: `${e.ref} triaged into ${str(d.groups)} groups${by}`, detail: '' };
    case 'import.completed':
      return { title: `Import from ${str(d.source)} into ${e.projectKey} finished`, detail: `${str(d.created)} created, ${str(d.updated)} updated` };
    case 'workflow.changed':
      return { title: `${e.projectKey} workflow changed${by}`, detail: '' };
    case 'board.changed':
      return { title: `${e.projectKey} board changed${by}`, detail: '' };
    case 'issue_types.changed':
      return { title: `${e.projectKey} issue types changed${by}`, detail: '' };
    default:
      return { title: `${e.type} on ${e.ref || e.projectKey}${by}`, detail: '' };
  }
}

const FAIL = new Set(['defect.created', 'test_result.failed', 'test_result.blocked']);

/** The request body for one app, from the event Trace published. */
export function render(format: Format, e: TraceEvent, link: string): unknown {
  const { title, detail } = describe(e);
  const text = detail ? `${title}\n${detail}` : title;
  switch (format) {
    case 'slack':
    case 'mattermost':
      return {
        text,
        blocks: [
          { type: 'section', text: { type: 'mrkdwn', text: `*${esc(title)}*${detail ? `\n${esc(detail)}` : ''}` } },
          { type: 'context', elements: [{ type: 'mrkdwn', text: `${e.projectKey} · <${link}|Open in Trace>` }] },
        ],
      };
    case 'teams':
      return {
        type: 'message',
        attachments: [{
          contentType: 'application/vnd.microsoft.card.adaptive',
          content: {
            $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4',
            body: [
              { type: 'TextBlock', text: title, weight: 'Bolder', wrap: true, color: FAIL.has(e.type) ? 'Attention' : 'Default' },
              ...(detail ? [{ type: 'TextBlock', text: detail, wrap: true, isSubtle: true }] : []),
            ],
            actions: [{ type: 'Action.OpenUrl', title: 'Open in Trace', url: link }],
          },
        }],
      };
    case 'discord':
      return {
        username: 'Trace',
        embeds: [{ title: title.slice(0, 256), description: detail.slice(0, 2000) || undefined, url: link, color: FAIL.has(e.type) ? 0xd1242f : 0x4f46e5 }],
      };
    case 'google-chat':
      return { text: `*${title}*${detail ? `\n${detail}` : ''}\n<${link}|Open in Trace>` };
    case 'json':
      return { ...e, summary: text, link };
  }
}

/** Slack-style text escaping. */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** GitHub-style signature of the exact body bytes: `sha256=<hex>`. */
export const sign = (secret: string, body: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/** Events an app can subscribe to, in the order the setup form lists them. */
export const EVENT_TYPES = [
  { type: 'work_item.created', group: 'Work', label: 'Story, task or epic created' },
  { type: 'defect.created', group: 'Work', label: 'Bug filed' },
  { type: 'work_item.updated', group: 'Work', label: 'Item changed (status, assignee, fields)' },
  { type: 'work_item.claimed', group: 'Work', label: 'Item claimed by a person or agent' },
  { type: 'work_item.released', group: 'Work', label: 'Claim released' },
  { type: 'work_item.linked', group: 'Work', label: 'Pull request or commit linked' },
  { type: 'test_run.completed', group: 'Testing', label: 'Test run finished (CI upload or browser run)' },
  { type: 'test_result.failed', group: 'Testing', label: 'Test failed' },
  { type: 'test_result.blocked', group: 'Testing', label: 'Test blocked' },
  { type: 'test_result.passed', group: 'Testing', label: 'Test passed' },
  { type: 'test_run.triaged', group: 'Testing', label: 'Failures grouped by triage' },
  { type: 'import.completed', group: 'Setup', label: 'Import from Jira or TestRail finished' },
  { type: 'workflow.changed', group: 'Setup', label: 'Workflow changed' },
  { type: 'board.changed', group: 'Setup', label: 'Board changed' },
  { type: 'issue_types.changed', group: 'Setup', label: 'Issue types changed' },
] as const;
export const EVENT_NAMES: string[] = EVENT_TYPES.map((e) => e.type);

/** How a delivery's body is shaped for the receiving service. */
export const FORMATS = ['json', 'slack', 'teams', 'discord', 'google-chat', 'mattermost'] as const;
export type Format = (typeof FORMATS)[number];

/** Categories in the order the marketplace shows them. */
export const CATEGORIES = ['Chat', 'Automation', 'Testing', 'Source code', 'Import', 'AI and agents'] as const;

const Host = z.string().regex(/^(\*\.)?[a-z0-9.-]+(:\d+)?$/, 'a host such as hooks.slack.com or *.example.com');

/**
 * One marketplace entry, read from marketplace/<id>.json. "webhook" apps send events
 * to an address the admin pastes in; "builtin" entries describe what ships with Trace
 * and point at where it is set up.
 */
export const ManifestSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/),
  name: z.string().min(2).max(40),
  publisher: z.string().min(2).max(60),
  category: z.enum(CATEGORIES),
  summary: z.string().min(10).max(140),
  description: z.string().min(10).max(1200),
  docs: z.url().optional(),
  kind: z.enum(['webhook', 'builtin']),
  format: z.enum(FORMATS).optional(),
  url: z
    .strictObject({
      label: z.string().min(2).max(60),
      placeholder: z.string().max(200),
      // Hosts the address may use; empty means any public https address.
      hosts: z.array(Host).max(10).default([]),
    })
    .optional(),
  defaultEvents: z.array(z.string()).max(EVENT_TYPES.length).default([]),
  setup: z.array(z.string().min(3).max(300)).max(8).default([]),
  // For builtin entries: where it is set up in Trace.
  opens: z.enum(['project-settings', 'test-runs', 'ai-key', 'docs']).optional(),
});
export type Manifest = z.infer<typeof ManifestSchema>;

export function checkManifest(raw: unknown): Manifest {
  const m = ManifestSchema.parse(raw);
  if (m.kind === 'webhook') {
    if (!m.format) throw new Error(`${m.id}: a webhook app needs a format`);
    if (!m.url) throw new Error(`${m.id}: a webhook app needs a url field`);
    if (!m.defaultEvents.length) throw new Error(`${m.id}: a webhook app needs defaultEvents`);
  } else if (!m.opens) {
    throw new Error(`${m.id}: a builtin entry needs "opens"`);
  }
  const unknown = m.defaultEvents.filter((e) => !EVENT_NAMES.includes(e));
  if (unknown.length) throw new Error(`${m.id}: unknown events ${unknown.join(', ')}`);
  return m;
}

export function marketplaceDir(): string {
  return process.env.MARKETPLACE_DIR ?? join(process.cwd(), '..', '..', 'marketplace');
}

/** Reads every manifest; a broken one fails loudly so it never ships unnoticed. */
export function loadCatalog(dir = marketplaceDir()): Manifest[] {
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  const apps = files.map((f) => {
    try {
      const m = checkManifest(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      if (`${m.id}.json` !== f) throw new Error(`file should be named ${m.id}.json`);
      return m;
    } catch (err) {
      throw new Error(`marketplace/${f}: ${(err as Error).message}`);
    }
  });
  return apps.sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) || a.name.localeCompare(b.name));
}

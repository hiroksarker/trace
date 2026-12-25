/**
 * Docs: the pure parts. Pages are Markdown with Trace's own additions:
 *  - `WEB-12`, `WEB-TC-4` and `WEB-DOC-3` show as live chips with the item's current status;
 *  - `[[Checkout spec]]` links to another page of the same space by its title;
 *  - a ```tql block lists the work items a search finds, always current;
 *  - a ```release block shows a release's readiness score and verdict, always current.
 */

export const MAX_TITLE = 200;
export const MAX_BODY = 500_000;
export const PAGE_STATUSES = ['draft', 'in_review', 'verified'] as const;
export type PageStatus = (typeof PAGE_STATUSES)[number];

export interface Mentions {
  /** Work items by project key and number, in the order first seen. */
  items: { key: string; number: number }[];
  cases: { key: string; number: number }[];
  pages: { key: string; number: number }[];
  /** `[[Title]]` links, as written. */
  titles: string[];
}

/** Code spans and fenced blocks, blanked out so refs inside code don't count (```tql blocks aside). */
function withoutCode(body: string): string {
  return body
    .replace(/```(\w*)[^\n]*\n[\s\S]*?(?:```|$)/g, (m, lang) => (lang === 'tql' || lang === 'release' ? m : ' '.repeat(m.length)))
    .replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length));
}

export const REF = /(?<![\w-])([A-Z][A-Z0-9]{1,9})-(?:(TC|DOC|RUN)-)?(\d{1,9})(?![\w-])/g;

/** The items, cases, pages and page titles a page's body mentions. Runs are left out: they have no backlinks. */
export function mentions(body: string): Mentions {
  const text = withoutCode(body);
  const out: Mentions = { items: [], cases: [], pages: [], titles: [] };
  const seen = new Set<string>();
  for (const m of text.matchAll(REF)) {
    const kind = m[2] === 'TC' ? 'cases' : m[2] === 'DOC' ? 'pages' : m[2] === 'RUN' ? null : 'items';
    if (!kind) continue;
    const id = `${kind}:${m[1]}-${m[3]}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out[kind].push({ key: m[1], number: Number(m[3]) });
  }
  for (const m of text.matchAll(/\[\[([^\]\n|]{1,200})(?:\|[^\]\n]*)?\]\]/g)) {
    const t = cleanTitle(m[1]);
    if (t && !out.titles.some((x) => x.toLowerCase() === t.toLowerCase())) out.titles.push(t);
  }
  return out;
}

/** "  Checkout   spec " -> "Checkout spec". */
export function cleanTitle(title: string): string {
  return title.trim().replace(/\s+/g, ' ');
}

export interface OpenTask {
  /** 0-based line in the body. */
  line: number;
  text: string;
}

/**
 * Unchecked checklist lines (`- [ ] Add retry to webhooks`) that name no work item yet: the ones
 * "Create work items" turns into stories. Lines inside code blocks are skipped.
 */
export function openTasks(body: string): OpenTask[] {
  const lines = body.split('\n');
  const out: OpenTask[] = [];
  let fence = false;
  lines.forEach((l, line) => {
    if (/^\s*```/.test(l)) fence = !fence;
    if (fence) return;
    const m = /^\s*[-*+] \[ \] (.+)$/.exec(l);
    if (!m) return;
    const text = m[1].trim();
    if (!text || new RegExp(REF.source).test(text)) return;
    out.push({ line, text });
  });
  return out;
}

/** Puts each new item's ref at the front of its checklist line: `- [ ] WEB-41 Add retry to webhooks`. */
export function linkTasks(body: string, made: { line: number; ref: string }[]): string {
  const lines = body.split('\n');
  for (const { line, ref } of made) {
    lines[line] = lines[line].replace(/^(\s*[-*+] \[ \] )/, `$1${ref} `);
  }
  return lines.join('\n');
}

/** Where a page goes among its siblings: halfway between its neighbours, or past the ends. */
export function positionBetween(before: number | null, after: number | null): number {
  if (before == null && after == null) return 1;
  if (before == null) return after! - 1;
  if (after == null) return before + 1;
  return (before + after) / 2;
}

/** True when moving `page` under `parent` would put it inside itself. `parentOf` maps id -> parent id. */
export function wouldCycle(page: string, parent: string | null, parentOf: Map<string, string | null>): boolean {
  for (let p = parent, hops = 0; p && hops < 10_000; p = parentOf.get(p) ?? null, hops++) {
    if (p === page) return true;
  }
  return false;
}

/** A line diff (longest common subsequence), for comparing two versions of a page. */
export type DiffLine = { op: 'same' | 'add' | 'del'; text: string };

export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n');
  const y = b.split('\n');
  // Trim the common head and tail first: most edits touch a few lines of a long page.
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let tail = 0;
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
  const xs = x.slice(head, x.length - tail);
  const ys = y.slice(head, y.length - tail);
  const out: DiffLine[] = x.slice(0, head).map((text) => ({ op: 'same', text }));
  if (xs.length * ys.length > 4_000_000) {
    // Too big to line up: show the middle as removed then added.
    out.push(...xs.map((text) => ({ op: 'del' as const, text })), ...ys.map((text) => ({ op: 'add' as const, text })));
  } else {
    const n = xs.length;
    const m = ys.length;
    const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i][j] = xs[i] === ys[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && xs[i] === ys[j]) {
        out.push({ op: 'same', text: xs[i] });
        i++;
        j++;
      } else if (i < n && (j === m || lcs[i + 1][j] >= lcs[i][j + 1])) {
        out.push({ op: 'del', text: xs[i++] });
      } else {
        out.push({ op: 'add', text: ys[j++] });
      }
    }
  }
  out.push(...x.slice(x.length - tail).map((text) => ({ op: 'same' as const, text })));
  return out;
}

/** How a sync fills in what only it knows: files on the page and links to other copied pages. */
export interface AdfHooks {
  /** A picture or file on the page (its media attrs); '' leaves it out. */
  media?: (attrs: Record<string, any>) => string;
  /** A link: return a Trace ref (such as WEB-DOC-4) for a page that was copied, or null to keep the address. */
  link?: (url: string) => string | null;
}

const escapeMd = (t: string) => t.replace(/([\\`*_[\]])/g, '\\$1');

/** Atlassian document format (a Confluence page body) as Markdown, keeping headings, lists, tables and code. */
export function adfToMarkdown(node: unknown, hooks: AdfHooks = {}): string {
  const walk = (n: any, depth = 0): string => {
    if (n == null) return '';
    if (typeof n === 'string') return n;
    const kids = (sep = '', d = depth) => (Array.isArray(n.content) ? n.content : []).map((c: unknown) => walk(c, d)).join(sep);
    switch (n.type) {
      case 'doc':
        return kids().replace(/\n{3,}/g, '\n\n').trim() + '\n';
      case 'text': {
        let t: string = n.text ?? '';
        for (const mark of n.marks ?? []) {
          if (mark.type === 'strong') t = `**${t}**`;
          else if (mark.type === 'em') t = `*${t}*`;
          else if (mark.type === 'code') t = `\`${t}\``;
          else if (mark.type === 'strike') t = `~~${t}~~`;
          else if (mark.type === 'link' && /^https?:\/\//.test(mark.attrs?.href ?? '')) t = `[${t}](${hooks.link?.(mark.attrs.href) ?? mark.attrs.href})`;
        }
        return t;
      }
      case 'hardBreak':
        return '\n';
      case 'mention':
      case 'emoji':
        return String(n.attrs?.text ?? n.attrs?.shortName ?? '');
      case 'inlineCard':
      case 'blockCard':
      case 'embedCard': {
        if (!n.attrs?.url) return '';
        const ref = hooks.link?.(n.attrs.url);
        return ref ?? `<${n.attrs.url}>`;
      }
      case 'status':
        return n.attrs?.text ? `**[${String(n.attrs.text).toUpperCase()}]**` : '';
      case 'date': {
        const ms = Number(n.attrs?.timestamp);
        return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString().slice(0, 10) : '';
      }
      case 'placeholder':
        return '';
      case 'mediaSingle':
      case 'mediaGroup':
        return (n.content ?? []).map((m: any) => walk(m, depth)).filter(Boolean).join('\n\n') + '\n\n';
      case 'mediaInline':
      case 'media': {
        if (n.attrs?.type === 'external' && /^https?:\/\//.test(n.attrs?.url ?? '')) return `![${escapeMd(n.attrs.alt ?? '')}](${n.attrs.url})`;
        return hooks.media?.(n.attrs ?? {}) ?? '';
      }
      case 'expand':
      case 'nestedExpand':
        return `**${escapeMd(String(n.attrs?.title || 'Details'))}**\n\n${kids()}`;
      case 'decisionList':
        return (n.content ?? []).map((d: any) => `- ✅ ${walk({ type: 'x', content: d.content }).trim()}`).join('\n') + '\n\n';
      case 'extension':
      case 'inlineExtension':
      case 'bodiedExtension': {
        const key = String(n.attrs?.extensionKey ?? '');
        const params = n.attrs?.parameters?.macroParams ?? {};
        if (key === 'jira' && params.key?.value) return String(params.key.value);
        if (n.type === 'bodiedExtension') return kids();
        if (/^(toc|children|pagetree|recently-updated|contributors|anchor)$/.test(key)) return '';
        return key ? `*(Confluence ${key} macro, not copied)*${n.type === 'inlineExtension' ? '' : '\n\n'}` : '';
      }
      case 'paragraph':
        return `${kids()}\n\n`;
      case 'heading':
        return `${'#'.repeat(Math.min(Math.max(Number(n.attrs?.level) || 2, 1), 6))} ${kids()}\n\n`;
      case 'blockquote':
        return kids().trim().split('\n').map((l: string) => `> ${l}`).join('\n') + '\n\n';
      case 'panel': {
        const kind = ({ info: 'INFO', note: 'NOTE', warning: 'WARNING', error: 'DANGER', success: 'TIP' } as Record<string, string>)[n.attrs?.panelType] ?? 'NOTE';
        return `> [!${kind}]\n` + kids().trim().split('\n').map((l: string) => `> ${l}`).join('\n') + '\n\n';
      }
      case 'codeBlock':
        return '```' + (n.attrs?.language ?? '') + '\n' + kids() + '\n```\n\n';
      case 'rule':
        return '---\n\n';
      case 'bulletList':
      case 'orderedList':
      case 'taskList':
        return (n.content ?? []).map((li: any, i: number) => {
          const mark = n.type === 'orderedList' ? `${i + 1}.` : n.type === 'taskList' ? (li.attrs?.state === 'DONE' ? '- [x]' : '- [ ]') : '-';
          const inner = li.type === 'taskItem' ? walk({ type: 'paragraph', content: li.content }, depth + 1) : walk(li, depth + 1);
          const [first, ...rest] = inner.trim().split('\n');
          return `${'  '.repeat(depth)}${mark} ${first}${rest.length ? '\n' + rest.filter(Boolean).join('\n') : ''}`;
        }).join('\n') + (depth ? '' : '\n\n');
      case 'listItem':
        return (n.content ?? []).map((c: any) => (c.type === 'paragraph' ? walk(c, depth).trim() : '\n' + walk(c, depth).trimEnd())).join('');
      case 'table': {
        const rows: string[][] = (n.content ?? []).map((r: any) => (r.content ?? []).map((c: any) => walk({ type: 'x', content: c.content }).replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim()));
        if (!rows.length) return '';
        const width = Math.max(...rows.map((r) => r.length));
        const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`;
        return [line(rows[0]), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n') + '\n\n';
      }
      default:
        return kids();
    }
  };
  return walk(node);
}

export interface Template {
  id: string;
  name: string;
  emoji: string;
  description: string;
  body: string;
}

const today = () => new Date().toISOString().slice(0, 10);

/** Page templates. `{key}` becomes the project key and `{release}` a release name, when one is picked. */
export const TEMPLATES: Template[] = [
  {
    id: 'blank', name: 'Blank page', emoji: '', description: 'Start from nothing.', body: '',
  },
  {
    id: 'requirements', name: 'Product requirements', emoji: '🎯',
    description: 'Goals, user stories and acceptance criteria, with a checklist that becomes work items.',
    body: `> [!INFO]
> **Status:** Draft · **Owner:** @you · **Target release:** {release}

## Problem
What is the problem, who has it and how do we know?

## Goals
-

## Not doing
-

## User stories
Write each story as a task. **Create work items** turns the unchecked ones into stories in {key} and links them here.

- [ ] As a shopper, I can …
- [ ] As an admin, I can …

## Acceptance criteria
1.

## Open questions
| Question | Owner | Answer |
| --- | --- | --- |
|  |  |  |

## Work in progress
Always current, straight from the board:

\`\`\`tql
project = {key} AND type = story AND status != done
\`\`\`
`,
  },
  {
    id: 'test-plan', name: 'Test plan', emoji: '🧪',
    description: 'Scope, approach, environments and exit criteria, with live release readiness.',
    body: `## Scope
What is in and out of this test effort.

## Approach
- Manual:
- Automated:
- Exploratory sessions:

## Environments
| Environment | URL | Data |
| --- | --- | --- |
| Staging |  |  |

## Entry criteria
- [ ] Stories are in "Ready for QA"
- [ ] Test cases reviewed and approved

## Exit criteria
- No open critical or major bugs
- Every acceptance criterion covered by a passing test

## Release readiness
\`\`\`release
{release}
\`\`\`

## Open bugs
\`\`\`tql
project = {key} AND type = bug AND status != done
\`\`\`
`,
  },
  {
    id: 'release-notes', name: 'Release notes', emoji: '🚀',
    description: 'What shipped, filled in live from the release: readiness, stories and fixed bugs.',
    body: `## {release}

\`\`\`release
{release}
\`\`\`

## New
\`\`\`tql
project = {key} AND release = "{release}" AND type = story
\`\`\`

## Fixed
\`\`\`tql
project = {key} AND release = "{release}" AND type = bug AND status = done
\`\`\`

## Known issues
\`\`\`tql
project = {key} AND release = "{release}" AND type = bug AND status != done
\`\`\`
`,
  },
  {
    id: 'meeting', name: 'Meeting notes', emoji: '🗓️',
    description: 'Agenda, notes and action items that become work items.',
    body: `**Date:** ${'{today}'} · **Attendees:**

## Agenda
1.

## Notes
-

## Decisions
-

## Action items
- [ ]
`,
  },
  {
    id: 'retro', name: 'Sprint retrospective', emoji: '🔁',
    description: 'What went well, what to change, and actions you can track.',
    body: `## What went well
-

## What could be better
-

## Actions
- [ ]

## Done this sprint
\`\`\`tql
project = {key} AND status = done AND updated >= -14d
\`\`\`
`,
  },
  {
    id: 'decision', name: 'Decision record', emoji: '⚖️',
    description: 'Context, options and the decision, so the why is never lost.',
    body: `> [!NOTE]
> **Decision:** Proposed · **Date:** ${'{today}'}

## Context
What is going on that needs a decision?

## Options
| Option | Pros | Cons |
| --- | --- | --- |
| A |  |  |
| B |  |  |

## Decision
We will …

## Consequences
-
`,
  },
  {
    id: 'runbook', name: 'Runbook', emoji: '🛠️',
    description: 'Steps to run, check and roll back, for on-call.',
    body: `> [!WARNING]
> Read the whole page before you start.

## When to use this

## Steps
1.

## Check it worked
-

## Roll back
1.

## Contacts
| Role | Who |
| --- | --- |
| On call |  |
`,
  },
];

/** A template's body for a project, with its placeholders filled. */
export function fillTemplate(t: Template, key: string, release?: string | null): string {
  return t.body
    .replaceAll('{key}', key)
    .replaceAll('{release}', release || 'Next release')
    .replaceAll('{today}', today());
}

/**
 * The opening of a page as plain text, for a feed: Markdown marks, code, tables and live blocks
 * dropped, cut at a word near `max` characters.
 */
export function excerpt(body: string, max = 220): string {
  const text = body
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .split('\n')
    .filter((l) => !/^\s*\|/.test(l) && !/^\s*>\s*\[!\w+\]\s*$/.test(l) && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(l))
    // Line marks first, while each line still starts a line: headings, quotes, lists, tasks.
    .map((l) => l.replace(/^\s*#{1,6}\s+/, '').replace(/^\s*(?:>\s*)+/, '').replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, ''))
    .join(' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_, t, l) => l || t)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<(https?:\/\/[^>]+)>/g, '$1')
    .replace(/\*{1,3}|~~|`|==/g, '').replace(/(^|\s)_{1,2}(?=\S)|(?<=\S)_{1,2}(?=\s|$)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max * 0.6)).replace(/[\s,.;:]+$/, '')}…`;
}

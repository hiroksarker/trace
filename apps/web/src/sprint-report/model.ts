import { tr } from '../i18n';
import type { ReportColumn, ReportEntry, ReportSection, ReportSettings, ReportTeam, SprintReportPage } from '../api';

/** The report's words and tables, shared by the page and by what "Copy" puts on the clipboard. */

export const SECTION_LABELS: Record<ReportSection, string> = {
  highlights: tr('Highlights'), velocity: tr('Velocity'), capacity: tr('Capacity'), last: tr('Last sprint'), plan: tr('This sprint'), people: tr('People'), notes: tr('Notes'),
};
export const COLUMN_LABELS: Record<ReportColumn, string> = {
  status: tr('Status'), assignee: tr('Assignee'), points: tr('Points'), priority: tr('Priority'), component: tr('Component'), due: tr('Due'),
};
export const KIND_LABELS: Record<ReportEntry['kind'], string> = { carryover: tr('Carried over'), planned: tr('Planned'), bug: tr('Production bug'), unplanned: tr('Unplanned') };
export const OUTCOME_LABELS: Record<ReportEntry['outcome'], string> = { done: tr('Finished'), open: tr('Not finished'), carried: tr('Carried over'), removed: tr('Taken out') };

export const num = (n: number | null | undefined) => (n === null || n === undefined ? '–' : String(Math.round(n * 10) / 10).replace('-', '−'));
export const signed = (n: number) => (n > 0 ? `+${num(n)}` : num(n));

export interface CapacityLine {
  id: string;
  label: string;
  sign: '' | '−' | '=';
  planned: number | null;
  actual: number | null;
  /** What came in against the target, for the two rows that have one. */
  over: boolean;
  hint: string;
}

/** The capacity table: what the team can take, less each kind of work, is what remains. */
export function capacityLines(t: ReportTeam): CapacityLine[] {
  const { points, rows, remaining } = t.capacity;
  const labels = {
    carryover: tr('Carried over from earlier sprints'), planned: tr('Features and planned bug fixes'), bug: tr('Production bugs'), unplanned: tr('Unplanned work'),
  };
  return [
    { id: 'capacity', label: tr('Points available (capacity)'), sign: '', planned: points, actual: null, over: false, hint: '' },
    ...rows.map((r) => ({
      id: r.id, label: tr(labels[r.id] + (r.target === null ? '' : ` (target under ${r.target}%)`)), sign: '−' as const, planned: r.planned, actual: r.actual, over: r.over,
      hint: tr(r.target !== null && r.taken ? `${num(r.taken)} came in${r.share === null ? '' : `, ${r.share}% of capacity`}` : ''),
    })),
    { id: 'remaining', label: tr('Points remaining (goal: 0)'), sign: '=', planned: remaining.planned, actual: remaining.actual, over: false, hint: '' },
  ];
}

export const delta = (l: CapacityLine) => (l.id === 'capacity' || l.id === 'remaining' || l.actual === null || l.planned === null ? null : l.actual - l.planned);
export const percent = (l: CapacityLine) => (delta(l) === null || !l.planned ? null : Math.round((l.actual! / l.planned) * 100));

export const cell = (e: ReportEntry, c: ReportColumn): string => {
  switch (c) {
    case 'status': return tr(e.state ?? e.stage);
    case 'assignee': return e.assignee?.name ?? tr('Unassigned');
    case 'points': return num(e.points);
    case 'priority': return e.priority === 'none' ? '–' : tr(e.priority[0].toUpperCase() + e.priority.slice(1));
    case 'component': return e.components.join(', ') || '–';
    case 'due': return e.due ?? '–';
  }
};

const KIND_ORDER: ReportEntry['kind'][] = ['carryover', 'planned', 'bug', 'unplanned'];
/** This sprint's tickets under the kind of work each is, then those taken out. */
export function planGroups(items: ReportEntry[]) {
  return [
    ...KIND_ORDER.map((k) => ({ id: k as string, label: KIND_LABELS[k], items: items.filter((i) => i.kind === k && i.outcome !== 'removed') })),
    { id: 'removed', label: tr('Taken out'), items: items.filter((i) => i.outcome === 'removed') },
  ].filter((g) => g.items.length);
}
/** The last sprint's tickets: what is left first, because that is what planning starts from. */
export function lastGroups(items: ReportEntry[]) {
  return [
    { id: 'left', label: tr('Not finished'), items: items.filter((i) => i.outcome === 'carried' || i.outcome === 'open') },
    { id: 'done', label: tr('Finished'), items: items.filter((i) => i.outcome === 'done') },
    { id: 'removed', label: tr('Taken out'), items: items.filter((i) => i.outcome === 'removed') },
  ].filter((g) => g.items.length);
}
/** How the sprint a plan starts from is going, or went. */
export const lastLine = (l: NonNullable<ReportTeam['last']>) =>
  tr(l.running
    ? `is still running: ${num(l.completed)} points finished and ${num(l.carried)} open.`
    : `finished ${num(l.completed)} of ${num(l.committed)} planned points${l.carried > 0 ? ` and left ${num(l.carried)}` : ''}.`);
export const groupPoints = (items: ReportEntry[]) => items.reduce((n, i) => n + (i.points ?? 0), 0);

/** A team's own name as it is; "No team" is Trace's word for the rest. */
export const teamName = (t: { teamId: string | null; name: string }) => (t.name === 'No team' && !t.teamId ? tr(t.name) : t.name);
export const OVERVIEW_HEAD = [tr('Team'), tr('Velocity'), tr('Capacity'), tr('Carried over'), tr('Planned'), tr('Finished'), tr('Remaining')];
export const overviewRow = (t: ReportTeam) => [
  teamName(t), num(t.velocity.average), num(t.capacity.points), num(t.capacity.rows.find((r) => r.id === 'carryover')?.planned), num(t.committed), num(t.completed), num(t.capacity.remaining.planned),
];

// ---- copying ----

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

interface Table { head: string[]; rows: string[][] }
interface Block { title?: string; level?: 2 | 3 | 4; lines?: string[]; table?: Table }

/** What one team's report says, as plain blocks, in the project's own order. */
function teamBlocks(t: ReportTeam, settings: ReportSettings): Block[] {
  const out: Block[] = [{ title: teamName(t), level: 2 }];
  const tickets = (groups: { label: string; items: ReportEntry[] }[]): Block[] => groups.map((g) => ({
    title: tr(`${g.label}: ${g.items.length}, ${num(groupPoints(g.items))} points`), level: 4,
    table: { head: [tr('Ticket'), tr('Title'), ...settings.columns.map((c) => COLUMN_LABELS[c])], rows: g.items.map((e) => [e.ref, e.title, ...settings.columns.map((c) => cell(e, c))]) },
  }));
  for (const { id, on } of settings.sections) {
    if (!on) continue;
    if (id === 'highlights' && t.highlights.length) out.push({ title: SECTION_LABELS[id], level: 3, lines: t.highlights.map((h) => h.text) });
    if (id === 'velocity' && t.velocity.sprints.length) {
      out.push({
        title: tr(`Velocity: ${num(t.velocity.average)} points a sprint`), level: 3,
        table: { head: [tr('Sprint'), tr('Planned'), tr('Finished')], rows: t.velocity.sprints.map((s) => [s.name, num(s.committed), num(s.completed)]) },
      });
    }
    if (id === 'capacity') {
      out.push({
        title: SECTION_LABELS[id], level: 3,
        table: {
          head: [tr('Description'), '', tr('Planned points'), tr('Actual points'), tr('Delta'), tr('% of planned')],
          rows: capacityLines(t).map((l) => [l.label, l.sign, num(l.planned), num(l.actual), delta(l) === null ? '–' : signed(delta(l)!), percent(l) === null ? '–' : `${percent(l)}%`]),
        },
      });
    }
    if (id === 'last' && t.last) {
      out.push({ title: `${t.last.name} ${lastLine(t.last)}`.slice(0, -1), level: 3 }, ...tickets(lastGroups(t.last.items)));
    }
    if (id === 'plan') out.push({ title: tr(`This sprint: ${num(t.plan.points)} points`), level: 3 }, ...tickets(planGroups(t.plan.items)));
    if (id === 'people' && t.people.length) {
      out.push({
        title: SECTION_LABELS[id], level: 3,
        table: { head: [tr('Name'), tr('Tickets'), tr('Points'), tr('Finished')], rows: t.people.map((p) => [p.id ? p.name : tr(p.name), String(p.items), num(p.points), num(p.done)]) },
      });
    }
    if (id === 'notes' && t.notes) out.push({ title: SECTION_LABELS[id], level: 3, lines: t.notes.split('\n').filter((l) => l.trim()) });
  }
  return out;
}

/**
 * The report for the clipboard: HTML, which Confluence, Google Docs and email paste as real tables,
 * and Markdown for places that take plain text. Ticket keys link back to Trace at `origin`.
 */
export function copyReport(page: SprintReportPage, teams: ReportTeam[], origin: string): { html: string; text: string } {
  const { sprint } = page.report!;
  const blocks: Block[] = [
    { title: sprint.name, level: 2, lines: [[sprint.startsOn, sprint.endsOn].filter(Boolean).join(' to '), sprint.goal && tr(`Goal: ${sprint.goal}`)].filter(Boolean) as string[] },
    ...(teams.length > 1 ? [{ title: tr('All teams'), level: 3 as const, table: { head: OVERVIEW_HEAD, rows: teams.map(overviewRow) } }] : []),
    ...teams.flatMap((t) => teamBlocks(t, page.settings)),
  ];
  const link = (ref: string) => `${origin}/?item=${encodeURIComponent(ref)}`;
  const isRef = (head: string[], i: number) => i === 0 && head[0] === tr('Ticket');
  const html = blocks.map((b) => [
    b.title && `<h${b.level}>${esc(b.title)}</h${b.level}>`,
    b.lines?.length && (b.level === 2 ? b.lines.map((l) => `<p>${esc(l)}</p>`).join('') : `<ul>${b.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`),
    b.table && `<table><thead><tr>${b.table.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${b.table.rows
      .map((r) => `<tr>${r.map((c, i) => `<td>${isRef(b.table!.head, i) ? `<a href="${esc(link(c))}">${esc(c)}</a>` : esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`,
  ].filter(Boolean).join('')).join('\n');
  const md = (s: string) => s.replace(/([\\|])/g, '\\$1').replace(/\n/g, ' ');
  const text = blocks.map((b) => [
    b.title && `${'#'.repeat(b.level!)} ${b.title}`,
    b.lines?.length && b.lines.map((l) => (b.level === 2 ? l : `- ${l}`)).join('\n'),
    b.table && [b.table.head, b.table.head.map(() => '---'), ...b.table.rows].map((r, n) => `| ${r.map((c, i) => (n > 1 && isRef(b.table!.head, i) ? `[${c}](${link(c)})` : md(c))).join(' | ')} |`).join('\n'),
  ].filter(Boolean).join('\n\n')).join('\n\n');
  return { html, text };
}

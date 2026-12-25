import { z } from 'zod';

/**
 * Custom dashboards: a named, ordered list of widgets. Each widget reads live data
 * when the dashboard is opened, so a dashboard is only its layout and queries.
 */

/** Fields a breakdown widget can group by, and the SQL each reads from the search base query. */
export const GROUP_BY = {
  status: 'w.status',
  type: 'w.type',
  issuetype: `COALESCE((SELECT it.name FROM item_types it WHERE it.id = w.item_type_id), w.type)`,
  priority: 'w.priority',
  severity: `COALESCE(w.severity, 'unset')`,
  assignee: `COALESCE(u.email, 'unassigned')`,
  project: 'p.key',
  release: `COALESCE(r.name, 'none')`,
  sprint: `COALESCE(s.name, 'none')`,
  coverage: `COALESCE(cov.level, 'no criteria')`,
  // An item in two components counts in both; one in none counts as "none".
  component: `unnest(COALESCE(NULLIF(ARRAY(SELECT c.name FROM work_item_components wc JOIN components c ON c.id = wc.component_id
    WHERE wc.work_item_id = w.id), '{}'), ARRAY['none']))`,
} as const;
export type GroupBy = keyof typeof GROUP_BY;

/** Workflow order, so a status breakdown reads left to right like the board. */
const ORDER: Partial<Record<GroupBy, string[]>> = {
  status: ['backlog', 'todo', 'in_progress', 'in_review', 'done'],
  priority: ['urgent', 'high', 'medium', 'low', 'none'],
  severity: ['critical', 'major', 'minor', 'unset'],
  coverage: ['none', 'partial', 'full', 'no criteria'],
};

const tql = z.string().max(2000);
const base = {
  id: z.string().min(1).max(40),
  title: z.string().trim().min(1).max(80),
  /** 1 is half the row, 2 the whole row. */
  width: z.union([z.literal(1), z.literal(2)]).default(1),
};

export const WidgetSchema = z.discriminatedUnion('type', [
  /** One number: how many items match. `tone` colors its icon and label: open, progress, critical or good. */
  z.object({
    ...base, type: z.literal('count'), query: tql,
    tone: z.enum(['open', 'progress', 'critical', 'good']).default('open'),
  }),
  /** Bars: matching items grouped by one field. */
  z.object({
    ...base, type: z.literal('breakdown'), query: tql,
    groupBy: z.enum(Object.keys(GROUP_BY) as [GroupBy, ...GroupBy[]]),
  }),
  /** A line of how many matching items were open each day (a burndown for a sprint query). */
  z.object({ ...base, type: z.literal('trend'), query: tql, days: z.number().int().min(7).max(90).default(14) }),
  /** The top matching items, in the query's ORDER BY. */
  z.object({ ...base, type: z.literal('list'), query: tql, limit: z.number().int().min(1).max(25).default(10) }),
  /** Pass, fail and other results of a project's recent test runs. */
  z.object({ ...base, type: z.literal('runs'), project: z.string().min(1).max(10), limit: z.number().int().min(3).max(30).default(10) }),
  /** A release's go or no-go readiness score. */
  z.object({ ...base, type: z.literal('readiness'), releaseId: z.uuid() }),
]);
export type Widget = z.infer<typeof WidgetSchema>;

export const WidgetsSchema = z
  .array(WidgetSchema)
  .max(24, 'a dashboard holds at most 24 widgets')
  .refine((ws) => new Set(ws.map((w) => w.id)).size === ws.length, 'widget ids must be unique');

/** Parses widgets, turning zod's issues into one readable line per problem. */
export function parseWidgets(input: unknown): { widgets?: Widget[]; errors?: string[] } {
  const r = WidgetsSchema.safeParse(input);
  if (r.success) return { widgets: r.data };
  return {
    errors: r.error.issues.map((i) => {
      const [index, ...rest] = i.path;
      const at = index === undefined ? 'widgets' : `widgets[${String(index)}]${rest.map((k) => `.${String(k)}`).join('')}`;
      return `${at}: ${i.message}`;
    }),
  };
}

/** Sorts breakdown rows by the field's natural order when it has one, else by count. */
export function sortGroups(groupBy: GroupBy, rows: { key: string; n: number }[]) {
  const order = ORDER[groupBy];
  return [...rows].sort((a, b) => {
    if (order) {
      const ia = order.indexOf(a.key), ib = order.indexOf(b.key);
      if (ia !== ib) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    }
    return b.n - a.n || a.key.localeCompare(b.key);
  });
}

export interface TrendPoint {
  day: string;
  open: number;
  created: number;
  done: number;
}

/** Fills days with no rows, so the line has one point per day from oldest to today. */
export function fillDays(rows: TrendPoint[], days: number, today: string): TrendPoint[] {
  const by = new Map(rows.map((r) => [r.day, r]));
  const end = Date.parse(`${today}T00:00:00Z`);
  const out: TrendPoint[] = [];
  let last = 0;
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(end - i * 86400e3).toISOString().slice(0, 10);
    const row = by.get(day);
    last = row ? row.open : last;
    out.push(row ?? { day, open: last, created: 0, done: 0 });
  }
  return out;
}

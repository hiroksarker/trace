import type { CaseStep } from './shared-steps.js';

/** A case's test data: its steps repeat for every row, with `{column}` in them replaced by the row's value. */
export interface DataTable {
  columns: string[];
  rows: string[][];
}
/** One row's values by column, in the table's order. */
export type Cells = [string, string][];

export const MAX_COLUMNS = 20;
export const MAX_ROWS = 200;
const MAX_VALUE = 2000;
const NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_ -]{0,39}$/u;

/** The table tidied for saving, or null when it holds nothing. Throws an Error that says what to fix. */
export function cleanData(table: DataTable | null | undefined): DataTable | null {
  if (!table) return null;
  if (table.rows.some((r) => r.some((v) => typeof v !== 'string' || v.length > MAX_VALUE))) {
    throw new Error(`a value in test data is text of up to ${MAX_VALUE} characters`);
  }
  const columns = table.columns.map((c) => c.trim());
  const rows = table.rows.map((r) => r.map((v) => v.trim()));
  if (!columns.length && !rows.length) return null;
  if (!columns.length) throw new Error('test data needs at least one column');
  if (columns.length > MAX_COLUMNS) throw new Error(`test data takes up to ${MAX_COLUMNS} columns`);
  const seen = new Set<string>();
  for (const c of columns) {
    if (!NAME.test(c)) throw new Error(`"${c}" can't name a column; use up to 40 letters, digits, spaces, - or _`);
    if (seen.has(c.toLowerCase())) throw new Error(`test data has two columns named "${c}"`);
    seen.add(c.toLowerCase());
  }
  const wrong = rows.findIndex((r) => r.length !== columns.length);
  if (wrong >= 0) throw new Error(`row ${wrong + 1} has ${rows[wrong].length} values for ${columns.length} columns`);
  const filled = rows.filter((r) => r.some(Boolean));
  if (!filled.length) throw new Error('test data needs at least one row');
  if (filled.length > MAX_ROWS) throw new Error(`test data takes up to ${MAX_ROWS} rows`);
  return { columns, rows: filled };
}

/** Text with each `{column}` replaced by the row's value. Braces that name no column, and `{{variables}}`, stay as they are. */
export function fill(text: string, cells: Cells): string {
  const values = new Map(cells.map(([k, v]) => [k.toLowerCase(), v]));
  return text.replace(/(?<!\{)\{([^{}\n]{1,60})\}/g, (all, name: string) => values.get(name.trim().toLowerCase()) ?? all);
}

export const cellsOf = (table: DataTable, row: number): Cells => table.columns.map((c, i) => [c, table.rows[row][i]]);

/** "card = Visa, result = Paid", to name a row in a comment, a bug or an export. */
export const rowName = (cells: Cells) => cells.map(([k, v]) => `${k} = ${v || '(empty)'}`).join(', ');

/** Every row's steps one after the other, for the browser runner, which follows a case from top to bottom. */
export function stepsForEveryRow(steps: CaseStep[], table: DataTable | null): CaseStep[] {
  if (!table) return steps;
  return table.rows.flatMap((_, r) => {
    const cells = cellsOf(table, r);
    return steps.map((s) => ({
      ...s, action: fill(s.action, cells),
      ...(s.expected !== undefined ? { expected: fill(s.expected, cells) } : {}),
      ...(s.data !== undefined ? { data: fill(s.data, cells) } : {}),
    }));
  });
}

export interface RowResult {
  cells: Cells;
  status: string;
  message: string | null;
}

/** Worst first: one failed row fails the test, and a test isn't finished while a row is untested. */
const ORDER = ['failed', 'blocked', 'retest', 'untested', 'passed', 'skipped'];

/** What the whole test counts as, and the rows that explain it. */
export function overall(rows: RowResult[]): { status: string; message: string | null } {
  const status = ORDER.find((s) => rows.some((r) => r.status === s)) ?? 'untested';
  const lines = rows
    .filter((r) => (status === 'passed' || status === 'untested' ? !!r.message : r.status === status))
    .map((r) => `${rowName(r.cells)}${r.message ? `: ${r.message}` : ''}`);
  return { status, message: lines.join('\n') || null };
}

import { tr } from '../i18n';
import type { CaseRules, DataRowResult, DataTable, SharedSteps, TestStep } from '../api';

/** A step in the case form. A use of a shared set is one row, whatever its number of steps. */
export interface DraftStep {
  action: string;
  expected: string;
  data: string;
  /** The shared set this row stands for; `action` is then its name. */
  shared?: string;
}
export const blankStep = (): DraftStep => ({ action: '', expected: '', data: '' });

/** A case's steps as form rows. */
export function toDraft(steps: TestStep[]): DraftStep[] {
  return steps
    .filter((s) => !s.shared || !s.part)
    .map((s) => ({ action: s.action, expected: s.expected ?? '', data: s.data ?? '', ...(s.shared ? { shared: s.shared } : {}) }));
}

/** Form rows as the steps to save. The server writes a shared set's steps out in place of its row. */
export function fromDraft(rows: DraftStep[]): TestStep[] {
  return rows
    .filter((s) => s.action.trim() || s.expected.trim())
    .map((s) =>
      s.shared
        ? { action: tr(s.action.trim() || 'Shared steps'), shared: s.shared, part: 0 }
        : { action: s.action.trim(), expected: s.expected.trim(), ...(s.data.trim() ? { data: s.data.trim() } : {}) },
    );
}

/** The rows with each shared set written out, to check them the way the server will. */
function written(rows: DraftStep[], sets: SharedSteps[]): DraftStep[] {
  return rows.flatMap((s) => {
    const set = s.shared && sets.find((x) => x.id === s.shared);
    return set ? set.steps.map((x) => ({ action: x.action, expected: x.expected ?? '', data: x.data ?? '' })) : [s];
  });
}

/** What the steps still need before the case can be saved. */
export function stepGaps(rows: DraftStep[], sets: SharedSteps[], rules: CaseRules | null): string[] {
  const steps = written(rows, sets).filter((s) => s.action.trim() || s.expected.trim());
  const out: string[] = [];
  if (!steps.length) out.push(tr('at least one step'));
  else if (!steps.some((s) => s.expected.trim())) out.push(tr('an expected result'));
  if (steps.some((s) => !s.action.trim())) out.push(tr('an action for every step'));
  if (rules?.everyStepExpected && steps.some((s) => s.action.trim() && !s.expected.trim())) out.push(tr('an expected result on every step'));
  return out;
}

/** The number each row starts at, counting every step of a shared set. */
export function numbers(rows: DraftStep[], sets: SharedSteps[]): number[] {
  let next = 1;
  return rows.map((s) => {
    const at = next;
    next += s.shared ? (sets.find((x) => x.id === s.shared)?.steps.length ?? 1) : 1;
    return at;
  });
}

export function moved<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Text with each `{column}` replaced by the row's value, as the server fills it. */
export function fill(text: string, cells: [string, string][]): string {
  const values = new Map(cells.map(([k, v]) => [k.toLowerCase(), v]));
  return text.replace(/\{([^{}\n]{1,60})\}/g, (all, name: string) => values.get(name.trim().toLowerCase()) ?? all);
}

/** Columns no text of the case uses, so their values would test nothing. */
export function unusedColumns(columns: string[], texts: string[]): string[] {
  const all = texts.join('\n').toLowerCase().replace(/\{\s+/g, '{').replace(/\s+\}/g, '}');
  return columns.map((c) => c.trim()).filter((c) => c && !all.includes(`{${c.toLowerCase()}}`));
}

/** The table as it is saved: no blank rows, and nothing at all without a named column. */
export function tidy(table: DataTable | null): DataTable | null {
  if (!table) return null;
  const rows = table.rows.filter((r) => r.some((v) => v.trim()));
  return table.columns.some((c) => c.trim()) || rows.length ? { columns: table.columns.map((c) => c.trim()), rows } : null;
}

/** What is wrong with the table, or null. The server has the last word. */
export function dataGap(table: DataTable | null): string | null {
  const t = tidy(table);
  if (!t) return null;
  if (t.columns.some((c) => !c)) return tr('a name for every column of test data');
  if (!t.rows.length) return tr('a row of test data');
  return null;
}

/** Cells pasted from a spreadsheet, or null for ordinary text. */
export function pasted(text: string): string[][] | null {
  const lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
  return lines.length > 1 || lines[0].includes('\t') ? lines.map((l) => l.split('\t')) : null;
}

/** The table with a pasted block laid over it from one cell, growing rows and columns as needed. */
export function paste(table: DataTable, row: number, col: number, block: string[][]): DataTable {
  const width = Math.max(table.columns.length, ...block.map((r) => col + r.length));
  const height = Math.max(table.rows.length, row + block.length);
  const columns = Array.from({ length: width }, (_, c) => table.columns[c] ?? '');
  const rows = Array.from({ length: height }, (_, r) =>
    Array.from({ length: width }, (_, c) => block[r - row]?.[c - col] ?? table.rows[r]?.[c] ?? ''),
  );
  return { columns, rows };
}

/** The next row to test after this one: the first untested below it, else above it, else null. */
export function nextRow(rows: DataRowResult[], after: number): number | null {
  const open = rows.filter((r) => r.status === 'untested' && r.position !== after).map((r) => r.position);
  return open.find((p) => p > after) ?? open[0] ?? null;
}

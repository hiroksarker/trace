import type { ResultStatus, RunDetail } from '../api';

export type RunTestRow = RunDetail['results'][number];

/** A folder of the run's tests. A folder that holds nothing but one other is shown as one line. */
export interface Folder {
  path: string;
  name: string;
  depth: number;
  /** The tests in the folder itself. */
  tests: RunTestRow[];
  children: Folder[];
  /** Of the whole folder in the run, whatever is filtered out. */
  done: number;
  total: number;
  counts: Partial<Record<ResultStatus, number>>;
}

const SEP = ' > ';

/** Folders in the order of their paths, only those with a test in `shown`. Progress is over every test of the run. */
export function folders(all: RunTestRow[], shown: RunTestRow[], none: string): Folder[] {
  const pathOf = (r: RunTestRow) => r.feature?.split('>').map((p) => p.trim()).filter(Boolean).join(SEP) || none;
  const nodes = new Map<string, Folder>();
  const roots: Folder[] = [];
  const at = (path: string): Folder => {
    const found = nodes.get(path);
    if (found) return found;
    const parts = path.split(SEP);
    const node: Folder = { path, name: parts.at(-1)!, depth: parts.length - 1, tests: [], children: [], done: 0, total: 0, counts: {} };
    nodes.set(path, node);
    if (parts.length > 1) at(parts.slice(0, -1).join(SEP)).children.push(node);
    else roots.push(node);
    return node;
  };
  for (const r of shown) at(pathOf(r)).tests.push(r);
  for (const r of all) {
    const parts = pathOf(r).split(SEP);
    for (let n = 1; n <= parts.length; n++) {
      const node = nodes.get(parts.slice(0, n).join(SEP));
      if (!node) continue;
      node.total++;
      if (!isLeft(r)) node.done++;
      node.counts[r.status as ResultStatus] = (node.counts[r.status as ResultStatus] ?? 0) + 1;
    }
  }
  const tidy = (list: Folder[], depth: number): Folder[] =>
    list
      .map((f) => {
        let node = f;
        let name = f.name;
        while (!node.tests.length && node.children.length === 1 && node.children[0].total === node.total) {
          node = node.children[0];
          name += SEP + node.name;
        }
        return { ...node, name, depth, children: tidy(node.children, depth + 1) };
      })
      .sort((a, b) => Number(a.path === none) - Number(b.path === none) || a.name.localeCompare(b.name));
  return tidy(roots, 0);
}

/** The tests as they stand on the page, top to bottom, without those in folders that are shut. */
export function flat(list: Folder[], shut: Set<string>): RunTestRow[] {
  return list.flatMap((f) => (shut.has(f.path) ? [] : [...f.tests, ...flat(f.children, shut)]));
}

export const isLeft = (r: { status: string }) => r.status === 'untested' || r.status === 'retest';

/** `''` for everyone and `-` for nobody; otherwise a user's id. */
export interface RunFilter { status: ResultStatus | ''; tester: string; text: string }

export function filtered(rows: RunTestRow[], f: RunFilter): RunTestRow[] {
  const words = f.text.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (f.status && r.status !== f.status) return false;
    if (f.tester && (f.tester === '-' ? r.assigned_to : r.assigned_to !== f.tester)) return false;
    const text = `${r.caseRef} ${r.title} ${r.feature ?? ''} ${r.defect ?? ''}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** The next test to do: the first one left below this one, else from the top. Null when this was the last. */
export function nextTest(order: RunTestRow[], after: string): string | null {
  const at = order.findIndex((r) => r.caseRef === after);
  const left = (r: RunTestRow) => isLeft(r) && r.caseRef !== after;
  return (order.slice(at + 1).find(left) ?? order.slice(0, Math.max(at, 0)).find(left))?.caseRef ?? null;
}

/** The test above or below. */
export function beside(order: RunTestRow[], from: string, step: 1 | -1): string | null {
  const at = order.findIndex((r) => r.caseRef === from);
  if (at < 0) return order[0]?.caseRef ?? null;
  return order[at + step]?.caseRef ?? null;
}

export const RESULT_KEYS: Record<string, ResultStatus> = { p: 'passed', f: 'failed', b: 'blocked', r: 'retest' };

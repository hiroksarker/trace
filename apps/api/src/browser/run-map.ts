/** Turns what each test did, step by step, into a map of the app's pages. */

export const MOVE_KINDS = ['open', 'click', 'fill', 'select', 'check', 'press', 'hover', 'upload', 'see', 'arrive', 'stop'] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];

export interface Move {
  step: number;
  kind: MoveKind;
  path: string;
  target: string | null;
  /** x, y, width and height, as parts of the window. */
  box: number[] | null;
}

export interface MapTest {
  caseRef: string;
  title: string;
  feature: string;
  status: string;
  /** How many steps it has. */
  steps: number;
  /** False for a test that only calls an API. */
  web: boolean;
  /** For a test in someone's code: what runs it. */
  tool: string | null;
  /** Its newest screenshot. */
  shot: string | null;
  /** The result, which its video and its live screen go by. */
  id: string;
  /** Counts up with each new picture of its screen while it runs. */
  live: number | null;
  filmed: boolean;
  tookMs: number | null;
  doing: { step: number; text: string }[] | null;
  moves: Move[];
}

export interface Mark {
  kind: MoveKind;
  target: string | null;
  box: number[];
  tests: string[];
}

const TOUCH = new Set<MoveKind>(['click', 'fill', 'select', 'check', 'press', 'hover', 'upload']);

const add = (list: string[], ref: string) => void (list.includes(ref) || list.push(ref));

export function buildMap(tests: MapTest[], pictures: Map<string, string>) {
  const pages = new Map<string, { path: string; picture: string | null; tests: string[]; touches: number; failed: string[]; marks: Map<string, Mark> }>();
  const lines = new Map<string, { from: string; to: string; tests: string[] }>();
  const starts = new Map<string, { path: string; tests: string[] }>();
  const out = tests.map((t) => {
    const route: string[] = [];
    for (const m of t.moves) {
      const page = pages.get(m.path) ?? { path: m.path, picture: pictures.get(m.path) ?? null, tests: [], touches: 0, failed: [], marks: new Map() };
      pages.set(m.path, page);
      add(page.tests, t.caseRef);
      if (TOUCH.has(m.kind)) page.touches++;
      if (m.kind === 'stop') add(page.failed, t.caseRef);
      if (m.box) {
        // The same button in two tests is one mark.
        const key = JSON.stringify([m.kind, m.target, m.box.map((n) => Math.round(n * 50))]);
        const mark = page.marks.get(key) ?? { kind: m.kind, target: m.target, box: m.box, tests: [] };
        page.marks.set(key, mark);
        add(mark.tests, t.caseRef);
      }
      const from = route.at(-1);
      if (from === m.path) continue;
      route.push(m.path);
      if (from === undefined) {
        const start = starts.get(m.path) ?? { path: m.path, tests: [] };
        starts.set(m.path, start);
        add(start.tests, t.caseRef);
      } else {
        const key = JSON.stringify([from, m.path]);
        const line = lines.get(key) ?? { from, to: m.path, tests: [] };
        lines.set(key, line);
        add(line.tests, t.caseRef);
      }
    }
    const { moves, ...rest } = t;
    const now = t.status === 'running' ? (moves.at(-1) ?? null) : null;
    const why = t.status === 'failed' ? (moves.filter((m) => m.kind === 'stop').at(-1)?.target ?? null) : null;
    return { ...rest, route, now, why };
  });
  return {
    pages: [...pages.values()].map((p) => ({ ...p, marks: [...p.marks.values()] })),
    lines: [...lines.values()], starts: [...starts.values()], tests: out,
  };
}

import type { RunMap } from './api';

/** A page on the map, in the map's own units. */
export const NODE = { width: 240, height: 150, across: 360, down: 230 };

export interface Placed { path: string; x: number; y: number }

/**
 * Puts pages in columns by how many pages away from the start they are, beside the page that leads to them.
 * A page keeps its column while a run goes on, unless a shorter way to it is found.
 * With `rows`, a column that would be longer goes on beside itself.
 */
export function layout(map: Pick<RunMap, 'pages' | 'lines' | 'starts'>, rows = Infinity): Map<string, Placed> {
  const depth = new Map<string, number>();
  const parent = new Map<string, string>();
  let next = map.starts.map((s) => s.path);
  // A start that another start leads to belongs after it.
  const led = new Set(map.lines.filter((l) => next.includes(l.from) && l.from !== l.to).map((l) => l.to));
  const first = next.filter((p) => !led.has(p));
  next = first.length ? first : next.slice(0, 1);
  for (const p of next) depth.set(p, 0);
  while (next.length) {
    const after: string[] = [];
    for (const from of next) {
      for (const l of map.lines) {
        if (l.from !== from || depth.has(l.to)) continue;
        depth.set(l.to, depth.get(from)! + 1);
        parent.set(l.to, from);
        after.push(l.to);
      }
    }
    next = after;
  }
  const columns: string[][] = [];
  for (const p of map.pages) (columns[depth.get(p.path) ?? 0] ??= []).push(p.path);
  const row = new Map<string, number>();
  const at = new Map<string, number>();
  let across = 0;
  for (const column of columns) {
    let free = 0;
    const wanted = (p: string) => row.get(parent.get(p) ?? '') ?? 0;
    for (const p of [...(column ?? [])].sort((a, b) => wanted(a) - wanted(b))) {
      const r = Math.max(free, wanted(p));
      row.set(p, r);
      at.set(p, across);
      free = r + 1;
    }
    if (free > rows) [...column].sort((a, b) => row.get(a)! - row.get(b)!).forEach((p, i) => (row.set(p, i % rows), at.set(p, across + Math.floor(i / rows))));
    across = Math.max(across, ...(column ?? []).map((p) => at.get(p)!)) + 1;
  }
  return new Map(map.pages.map((p) => [p.path, { path: p.path, x: at.get(p.path)! * NODE.across, y: row.get(p.path)! * NODE.down }]));
}

/** The line from one page to another: forward from side to side, and back around underneath. */
export function curve(a: Placed, b: Placed): string {
  const mid = NODE.height / 2;
  if (b.x > a.x) {
    const [x1, y1, x2, y2] = [a.x + NODE.width, a.y + mid, b.x, b.y + mid];
    const bend = (x2 - x1) / 2;
    return `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`;
  }
  const [x1, x2, y] = [a.x + NODE.width * 0.35, b.x + NODE.width * 0.65, NODE.height + 26];
  if (a.x === b.x) {
    // Above or below each other: past their left side.
    const side = a.x - 46;
    return `M${a.x} ${a.y + mid + 18}C${side} ${a.y + mid + 18} ${side} ${b.y + mid + 18} ${b.x} ${b.y + mid + 18}`;
  }
  const low = Math.max(a.y, b.y) + y + 34;
  return `M${x1} ${a.y + NODE.height}C${x1} ${low} ${x2} ${low} ${x2} ${b.y + NODE.height}`;
}

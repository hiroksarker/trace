import type { Placed } from '../mapLayout';
import type { MindNode } from './tree';

/** Sizes on the map, in its own units. */
export const SIZE = { width: 232, height: 58, gap: 12, across: 50, root: { width: 290, height: 104 } };

export interface Spot extends Placed {
  node: MindNode;
  side: -1 | 1;
  /** Which branch of the centre it belongs to, for its colour. */
  branch: number;
  /** The line from what it grows out of. */
  line: string;
}

/** A branch stands on its line; a case is a box whose line meets its middle. */
const meets = (n: MindNode) => (n.kind === 'branch' ? SIZE.height - 2 : SIZE.height / 2);

/**
 * The centre at 0,0, with branches to the right until half the height is used and the rest to the left.
 * Nothing overlaps: a node has as much room as everything open under it.
 */
export function layout(root: MindNode, childrenOf: (n: MindNode) => MindNode[]): Map<string, Spot> {
  const room = new Map<string, number>();
  const measure = (n: MindNode): number => {
    const kids = childrenOf(n).map(measure);
    const h = Math.max(SIZE.height, kids.reduce((a, b) => a + b, 0) + SIZE.gap * Math.max(0, kids.length - 1));
    room.set(n.id, h);
    return h;
  };
  const top = childrenOf(root);
  const total = top.map(measure).reduce((a, b) => a + b, 0);
  const spots = new Map<string, Spot>();
  spots.set(root.id, { path: root.id, x: -SIZE.root.width / 2, y: -SIZE.root.height / 2, node: root, side: 1, branch: -1, line: '' });

  const place = (nodes: MindNode[], side: -1 | 1, depth: number, from: { x: number; y: number }, branchOf: (i: number) => number) => {
    const high = nodes.reduce((a, n) => a + room.get(n.id)!, 0) + SIZE.gap * (nodes.length - 1);
    // A node's children are centred on its line.
    let y = from.y - high / 2;
    const near = SIZE.root.width / 2 + SIZE.across + depth * (SIZE.width + SIZE.across);
    nodes.forEach((n, i) => {
      const h = room.get(n.id)!;
      const my = y + h / 2;
      const x1 = side * near;
      const bend = (x1 - from.x) / 2;
      spots.set(n.id, {
        path: n.id, x: side > 0 ? near : -near - SIZE.width, y: my - meets(n), node: n, side, branch: branchOf(i),
        line: `M${from.x} ${from.y}C${from.x + bend} ${from.y} ${x1 - bend} ${my} ${x1} ${my}`,
      });
      const kids = childrenOf(n);
      if (kids.length) place(kids, side, depth + 1, { x: side * (near + SIZE.width), y: my }, () => branchOf(i));
      y += h + SIZE.gap;
    });
  };
  let used = 0;
  let split = 0;
  while (split < top.length && (split === 0 || used + room.get(top[split].id)! / 2 <= total / 2)) used += room.get(top[split++].id)!;
  const edge = (side: number) => ({ x: (side * SIZE.root.width) / 2, y: 0 });
  place(top.slice(0, split), 1, 0, edge(1), (i) => i);
  place(top.slice(split), -1, 0, edge(-1), (i) => split + i);
  return spots;
}

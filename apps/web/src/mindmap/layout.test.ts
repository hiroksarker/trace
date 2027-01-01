import { expect, test } from 'vitest';
import { layout, SIZE } from './layout';
import type { MindNode } from './tree';

const node = (id: string, children: MindNode[] = [], kind: MindNode['kind'] = children.length ? 'branch' : 'case'): MindNode => ({ id, kind, title: id, children });
const all = (n: MindNode) => n.children;

test('branches share both sides of the centre, and nothing lies on anything else', () => {
  const root = node('root', [
    node('a', [node('a1'), node('a2', [node('a21'), node('a22'), node('a23')]), node('a3')]),
    node('b', [node('b1')]), node('c', [node('c1'), node('c2'), node('c3'), node('c4')]), node('d'),
  ], 'root');
  const spots = [...layout(root, all).values()];
  expect(spots).toHaveLength(16);
  expect(new Set(spots.filter((s) => s.node.id !== 'root').map((s) => s.side))).toEqual(new Set([1, -1]));
  const size = (id: string) => (id === 'root' ? SIZE.root : SIZE);
  for (const a of spots) for (const b of spots) {
    if (a === b) continue;
    const apart = a.x + size(a.path).width <= b.x || b.x + size(b.path).width <= a.x || a.y + size(a.path).height <= b.y || b.y + size(b.path).height <= a.y;
    expect(apart, `${a.path} and ${b.path}`).toBe(true);
  }
});

test('the centre stays where it is when a branch opens, and a branch keeps its colour', () => {
  const root = node('root', [node('a', [node('a1'), node('a2')]), node('b', [node('b1')]), node('c')], 'root');
  const shut = layout(root, (n) => (n.id === 'root' ? n.children : []));
  const open = layout(root, all);
  expect([open.get('root')!.x, open.get('root')!.y]).toEqual([shut.get('root')!.x, shut.get('root')!.y]);
  expect(open.get('b')!.branch).toBe(shut.get('b')!.branch);
  expect(open.get('b1')!.branch).toBe(open.get('b')!.branch);
  expect(layout(node('root', [], 'root'), all).size).toBe(1);
});

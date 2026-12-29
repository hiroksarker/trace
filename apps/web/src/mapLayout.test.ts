import { expect, test } from 'vitest';
import { layout, NODE } from './mapLayout';

const page = (path: string) => ({ path, picture: null, tests: [], touches: 0, failed: [], marks: [] });
const line = (from: string, to: string) => ({ from, to, tests: [] });
const at = (l: ReturnType<typeof layout>) => Object.fromEntries([...l].map(([p, { x, y }]) => [p, `${x / NODE.across},${y / NODE.down}`]));

test('pages stand in columns by how far from the start they are, and never on top of each other', () => {
  const l = layout({
    starts: [{ path: '/', tests: [] }],
    pages: ['/', '/menu', '/login', '/cart', '/help', '/pizza'].map(page),
    lines: [line('/', '/menu'), line('/', '/login'), line('/menu', '/cart'), line('/login', '/help'), line('/menu', '/pizza'), line('/cart', '/')],
  });
  expect(at(l)).toEqual({ '/': '0,0', '/menu': '1,0', '/login': '1,1', '/cart': '2,0', '/pizza': '2,1', '/help': '2,2' });
});

test('a start that another start leads to stands after it, and a circle of starts still shows', () => {
  expect(at(layout({ starts: [{ path: '/cart', tests: [] }, { path: '/', tests: [] }], pages: [page('/cart'), page('/')], lines: [line('/', '/cart')] }))).toEqual({ '/': '0,0', '/cart': '1,0' });
  const both = layout({ starts: [{ path: '/a', tests: [] }, { path: '/b', tests: [] }], pages: [page('/a'), page('/b')], lines: [line('/a', '/b'), line('/b', '/a')] });
  expect(at(both)).toEqual({ '/a': '0,0', '/b': '1,0' });
});

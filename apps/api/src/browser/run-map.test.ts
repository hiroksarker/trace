import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMap, type MapTest, type Move } from './run-map.js';

const move = (kind: Move['kind'], path: string, target: string | null = null, box: number[] | null = null): Move => ({ step: 1, kind, path, target, box });
const one = (caseRef: string, status: string, moves: Move[]): MapTest => ({ caseRef, status, moves, title: caseRef, feature: '', steps: 2, web: true, tool: null, shot: null, id: caseRef, live: null, filmed: false, tookMs: null, doing: null });

test('pages, the ways between them and what was touched come from what tests did', () => {
  const map = buildMap([
    one('A', 'passed', [move('open', '/'), move('click', '/', 'Menu', [0.5, 0.1, 0.1, 0.05]), move('see', '/menu', 'Pizza', [0.1, 0.1, 0.1, 0.1]), move('click', '/menu', 'Back'), move('arrive', '/')]),
    one('B', 'failed', [move('open', '/'), move('click', '/', 'Menu', [0.501, 0.1, 0.1, 0.05]), move('stop', '/menu', 'no button')]),
    one('C', 'running', [move('open', '/menu'), move('press', '/menu', 'Enter')]),
    one('D', 'waiting', []),
  ], new Map([['/', 'pic']]));
  assert.deepEqual(map.pages.map((p) => [p.path, p.picture, p.tests, p.touches, p.failed]), [['/', 'pic', ['A', 'B'], 2, []], ['/menu', null, ['A', 'B', 'C'], 2, ['B']]]);
  // The same button in two tests is one mark.
  assert.deepEqual(map.pages[0].marks.map((m) => [m.target, m.tests]), [['Menu', ['A', 'B']]]);
  assert.deepEqual(map.lines, [{ from: '/', to: '/menu', tests: ['A', 'B'] }, { from: '/menu', to: '/', tests: ['A'] }]);
  assert.deepEqual(map.starts, [{ path: '/', tests: ['A', 'B'] }, { path: '/menu', tests: ['C'] }]);
  assert.deepEqual(map.tests.map((t) => t.why), [null, 'no button', null, null]);
  assert.deepEqual(map.tests.map((t) => [t.route.join(' '), t.now?.target ?? null]), [['/ /menu /', null], ['/ /menu', null], ['/menu', 'Enter'], ['', null]]);
});

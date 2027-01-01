import { expect, test } from 'vitest';
import type { DesignedDraft, ItemDetail, ItemTests, RunDetail, RunMap, TestCaseRow, TestDesign } from '../api';
import { featureTree, type MindNode, runTree, storyTree, tally } from './tree';

/** The map in words: one line a node, two spaces for each level. */
const words = (n: MindNode, depth = 0): string[] => [
  `${'  '.repeat(depth)}${n.title}${n.status ? ` [${n.status}]` : ''}${n.note ? ` (${n.note})` : ''}`, ...n.children.flatMap((c) => words(c, depth + 1)),
];
const row = (n: number, title: string, feature: string, status = 'approved') => ({ ref: `SHOP-TC-${n}`, title, feature, status }) as TestCaseRow;

test('a feature shows its folders and cases with their latest results', () => {
  const cases = [row(1, 'Pay by card', 'Checkout > Payments'), row(2, 'Old way', 'Checkout > Payments', 'deprecated'), row(3, 'Use a coupon', 'Checkout'), row(4, 'Other', 'Checkout extras')];
  const map = featureTree('Web shop', 'Checkout', cases, new Map([['SHOP-TC-1', 'failed']]));
  expect(words(map)).toEqual(['Checkout', '  Payments', '    Pay by card [failed]', '  Use a coupon [untested]']);
  expect(tally(map)).toEqual({ cases: 2, failed: 1, drafts: 0, gaps: 0 });
  expect(words(featureTree('Web shop', '', cases, new Map()))[0]).toBe('Web shop');
});

const test1 = (n: number, title: string, status: string, via: string[] = []) => ({ ref: `SHOP-TC-${n}`, title, status, via }) as ItemTests['tests'][number];
const criterion = (id: string, text: string, refs: number[] = []) => ({ id, text, covered_by: refs.map((n) => ({ ref: `SHOP-TC-${n}`, title: '' })) });

test('a story without an analysis shows its criteria, and what no test checks', () => {
  const item = { ref: 'SHOP-2', title: 'Pay by card', criteria: [criterion('c1', 'A valid card is charged', [1]), criterion('c2', 'A declined card says why')] } as ItemDetail;
  expect(words(storyTree({ item, tests: [test1(1, 'Valid card', 'passed')], design: null, drafts: [] }))).toEqual([
    'Pay by card (SHOP-2)', '  A valid card is charged', '    Valid card [passed]', '  A declined card says why', '    No test yet',
  ]);
});

test('a story with an analysis shows its rules, drafts, questions and other tests', () => {
  const item = { ref: 'SHOP-2', title: 'Pay by card', criteria: [criterion('c1', 'A valid card is charged', [1])] } as ItemDetail;
  const design = { analysis: {
    acceptance_criteria: [{ id: 'AC-1', text: 'A valid card is charged', derived: false }, { id: 'AC-2', text: 'A receipt is sent', derived: true }],
    business_rules: [{ id: 'BR-1', text: 'Only in euros' }], must_never_happen: [{ id: 'NV-1', text: 'Charged twice' }], open_questions: ['Which cards?'],
  } } as unknown as TestDesign;
  const draft = (id: string, status: string, tracesTo: string[], more = {}) => ({ id, title: `Draft ${id}`, status, tracesTo, ...more }) as DesignedDraft;
  const drafts = [
    draft('a', 'pending', ['AC-1', 'BR-1'], { criterionIds: ['c1'] }), draft('b', 'rejected', ['NV-1']), draft('c', 'accepted', ['BR-1'], { caseRef: 'SHOP-TC-5' }),
  ];
  const map = storyTree({ item, tests: [test1(1, 'Valid card', 'passed'), test1(5, 'Euros only', 'failed'), test1(6, 'Smoke', 'passed')], design: design, drafts: drafts });
  expect(words(map)).toEqual([
    'Pay by card (SHOP-2)',
    '  A valid card is charged', '    Valid card [passed]', '    Draft a', '  A receipt is sent (Worked out by AI)', '    No test yet',
    '  Only in euros (Rule)', '    Euros only [failed]', '    Draft a',
    '  Charged twice (Must never happen)', '    No test yet',
    '  Open questions', '    Which cards?',
    '  Other tests', '    Smoke [passed]',
  ]);
  expect(tally(map)).toEqual({ cases: 3, failed: 1, drafts: 1, gaps: 2 });
});

test('a version marks what is new, what people wrote, and tests that no longer fit', () => {
  const item = { ref: 'SHOP-2', title: 'Pay by card', criteria: [criterion('c1', 'Reworded since', [1])] } as ItemDetail;
  const design = { analysis: {
    acceptance_criteria: [{ id: 'AC-1', text: 'A valid card is charged', derived: false }], must_never_happen: [], open_questions: [],
    business_rules: [{ id: 'BR-1', text: 'Only in euros' }, { id: 'BR-2', text: 'No gift cards', edited_by: 'Rina' }],
    tests: [{ ref: 'SHOP-TC-1', verdict: 'keep', why: '', traces_to: ['AC-1'] }, { ref: 'SHOP-TC-5', verdict: 'update', why: 'The limit changed', traces_to: ['BR-1'] }],
  } } as unknown as TestDesign;
  const story = { item, tests: [test1(1, 'Valid card', 'passed'), test1(5, 'Euros only', 'passed')], design, drafts: [], difference: { added: ['BR-1'], removed: [] } };
  const rules = ['  Only in euros (Rule · New)', '    Euros only [passed] (Needs an update: The limit changed)', '  No gift cards (Rule · Edited)', '    No test yet'];
  expect(words(storyTree(story))).toEqual(['Pay by card (SHOP-2)', '  Reworded since', '    Valid card [passed]', ...rules]);
  expect(words(storyTree({ ...story, old: true }))).toEqual(['Pay by card (SHOP-2)', '  A valid card is charged', '    Valid card [passed]', ...rules]);
});

test('several stories stand around one centre', () => {
  const story = (n: number) => ({ item: { ref: `SHOP-${n}`, title: `Story ${n}`, criteria: [criterion('c', 'It works')] } as ItemDetail, tests: [], design: null, drafts: [] });
  expect(words(storyTree(story(2), story(3)))).toEqual([
    '2 stories', '  Story 2 (SHOP-2)', '    It works', '      No test yet', '  Story 3 (SHOP-3)', '    It works', '      No test yet',
  ]);
});

test('an epic shows its stories and their tests', () => {
  const item = { ref: 'SHOP-1', title: 'Checkout', criteria: [], children: [{ ref: 'SHOP-2', title: 'Pay' }, { ref: 'SHOP-3', title: 'Coupons' }] } as unknown as ItemDetail;
  expect(words(storyTree({ item, tests: [test1(1, 'Valid card', 'passed', ['SHOP-2'])], design: null, drafts: [] }))).toEqual([
    'Checkout (SHOP-1)', '  Pay (SHOP-2)', '    Valid card [passed]', '  Coupons (SHOP-3)', '    No test yet',
  ]);
});

const run = { ref: 'SHOP-RUN-1', name: 'Nightly', results: [
  { caseRef: 'SHOP-TC-1', title: 'Pay', status: 'failed', feature: 'Checkout', message: 'x', evidence: [{ step: 1, action: 'Open "/"', expected: '', status: 'passed' }, { step: 2, action: 'Click "Pay"', expected: '', status: 'failed', note: 'No such button' }] },
  { caseRef: 'SHOP-TC-2', title: 'Search', status: 'untested', feature: '' },
  { caseRef: 'SHOP-TC-3', title: 'From CI', status: 'failed', feature: '', message: 'Expected 2\nat line 4' },
] } as unknown as RunDetail;
const map = {
  pages: [{ path: '/', tests: ['SHOP-TC-1', 'SHOP-TC-2'], failed: [] }, { path: '/cart', tests: ['SHOP-TC-1'], failed: ['SHOP-TC-1'] }],
  tests: [{ caseRef: 'SHOP-TC-2', status: 'running', doing: [{ step: 1, text: 'Type "mug"' }] }],
} as unknown as RunMap;

test('a run shows its tests, where each step went, and what runs now', () => {
  expect(words(runTree(run, map, 'feature'))).toEqual([
    'Nightly (SHOP-RUN-1)', '  Checkout', '    Pay [failed]', '      Open "/" [passed]', '      Click "Pay" [failed] (No such button)',
    '  Search [running] (Type "mug")', '  From CI [failed]', '    Expected 2 [failed]',
  ]);
});

test('a folder that holds the whole run is named in the centre', () => {
  const one = { ...run, results: [{ ...run.results[1], feature: 'Shop > Search' }, { ...run.results[1], caseRef: 'SHOP-TC-9', title: 'Sort', feature: 'Shop > List' }] } as RunDetail;
  expect(words(runTree(one, null, 'page'))).toEqual(['Nightly (SHOP-RUN-1 · Shop)', '  Search', '    Search [untested]', '  List', '    Sort [untested]']);
});

test('a run by page says where a test stopped', () => {
  expect(words(runTree(run, map, 'page'))).toEqual([
    'Nightly (SHOP-RUN-1)', '  /', '    Pay [failed] (Stopped on another page)', '    Search [running] (Type "mug")', '  /cart', '    Pay [failed]', '  No page opened', '    From CI [failed]',
  ]);
  const ids = (n: MindNode): string[] => [n.id, ...n.children.flatMap(ids)];
  const all = ids(runTree(run, map, 'page'));
  expect(new Set(all).size).toBe(all.length);
});

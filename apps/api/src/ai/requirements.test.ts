import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildDesignPrompt,
  checkDesign,
  cleanDesign,
  confluencePageId,
  pageLinks,
  type DesignAnswer,
  TestDesignSchema,
} from './requirements.js';

const step = (action: string, expected: string) => ({ action, expected });
const oracle = (ref: string) => ({ kind: 'ac' as const, ref, question: '' });

const raw = (): DesignAnswer => ({
  evaluation: [{ source: 'Checkout spec', finding: 'Names the 3-D Secure limit', verdict: 'adds' }],
  existing_tests: [],
  analysis: {
    summary: 'Shoppers pay by card at checkout.',
    actor: 'Shopper',
    acceptance_criteria: [
      { id: 'AC-1', text: 'Model rewrote this', derived: false, source: 'Ticket' },
      { id: 'AC-2', text: 'Declined cards show an error', derived: false, source: 'Ticket' },
      { id: 'AC-7', text: 'The Pay button is disabled while paying', derived: true, source: 'Checkout spec' },
    ],
    business_rules: [{ id: 'br-4', text: 'Orders over 5000 need 3-D Secure', source: 'Checkout spec' }],
    must_never_happen: [{ id: 'NV-1', text: 'A shopper is charged twice', why: 'Refunds cost support time' }],
    open_questions: ['Which card brands?', ' '],
    assumptions: [],
  },
  cases: [
    {
      title: 'Verify 3-D Secure opens for 5000.01', priority: 'high', kind: 'boundary', preconditions: '',
      steps: [step('Pay 5000.01', 'The 3-D Secure challenge opens')], traces_to: ['BR-4'], oracle: oracle('BR-4'), motivating_risk: '',
    },
    {
      title: '[Web] Verify a Visa card pays', priority: 'medium', kind: 'happy_path', preconditions: 'Cart with one item',
      steps: [step('Pay with Visa', 'It works as expected')], traces_to: ['AC-1', 'AC-99'], oracle: oracle('AC-1'), motivating_risk: '',
    },
    {
      title: '[Web] Verify a Visa card pays!', priority: 'low', kind: 'happy_path', preconditions: '',
      steps: [step('Pay', 'Paid')], traces_to: ['AC-1'], oracle: oracle('AC-1'), motivating_risk: '',
    },
    {
      title: '[Web] Verify double-click on Pay charges once', priority: 'high', kind: 'never', preconditions: 'Run case 2 first',
      steps: [step('Double-click Pay', 'One order exists and one charge shows in the gateway')], traces_to: ['AC-7', 'NV-1'],
      oracle: oracle('NV-1'), motivating_risk: 'A slow gateway lets a second click through',
    },
  ],
});

test('clean keeps the ticket criteria word for word and renumbers the rest', () => {
  const d = cleanDesign(raw(), ['Visa is accepted', 'Declined cards show an error'], ['Web', 'API']);
  assert.deepEqual(d.analysis.acceptance_criteria.map((c) => [c.id, c.text, c.derived]), [
    ['AC-1', 'Visa is accepted', false],
    ['AC-2', 'Declined cards show an error', false],
    ['AC-3', 'The Pay button is disabled while paying', true],
  ]);
  assert.equal(d.analysis.business_rules[0].id, 'BR-1');
  assert.deepEqual(d.analysis.open_questions, ['Which card brands?']);
  // Duplicate title dropped, unknown ids dropped, AC cases sorted first, surface added.
  assert.deepEqual(d.cases.map((c) => c.title), [
    '[Web] Verify a Visa card pays',
    '[Web] Verify double-click on Pay charges once',
    '[Web] Verify 3-D Secure opens for 5000.01',
  ]);
  assert.deepEqual(d.cases[0].traces_to, ['AC-1']);
  assert.deepEqual(d.cases[1].traces_to, ['AC-3', 'NV-1']);
  assert.deepEqual(d.cases[2].traces_to, ['BR-1']);
});

test('the gate fails an uncovered criterion and flags weak checks', () => {
  const gate = checkDesign(cleanDesign(raw(), ['Visa is accepted', 'Declined cards show an error'], ['Web']));
  assert.equal(gate.verdict, 'FAIL');
  const by = (rule: string) => gate.findings.filter((f) => f.rule === rule).map((f) => f.message);
  assert.deepEqual(by('coverage'), ['AC-2 has no test case: Declined cards show an error']);
  assert.match(by('weak-check')[0], /would pass whatever the app does/);
  assert.equal(by('risk').length, 1, 'the high case with no motivating risk');
  assert.equal(by('independent').length, 1);
  assert.deepEqual(gate.coverage.find((c) => c.id === 'AC-1'), { id: 'AC-1', text: 'Visa is accepted', kind: 'ac', cases: 1 });
});

test('the gate passes when every criterion has a case', () => {
  const d = cleanDesign(raw(), ['Visa is accepted'], ['Web']);
  d.analysis.acceptance_criteria = d.analysis.acceptance_criteria.slice(0, 1);
  assert.equal(checkDesign(d).verdict, 'PASS');
});

test('the prompt fences sources and numbers the ticket criteria', () => {
  const prompt = buildDesignPrompt({
    ref: 'WEB-3', type: 'story', title: 'Pay by card', criteria: ['Visa is accepted'],
    sources: [{ kind: 'page', label: 'Spec "v2"', text: 'x'.repeat(30_000) }], surfaces: ['Web', 'API'], existingTests: [],
  });
  assert.match(prompt, /AC-1\. Visa is accepted/);
  assert.match(prompt, /<source kind="page" label="Spec &quot;v2&quot;">/);
  assert.match(prompt, /\[… cut at 20000 characters\]/);
  assert.match(prompt, /<surfaces>Web, API<\/surfaces>/);
});

test('schema has the shape the model must return', () => {
  assert.ok(TestDesignSchema.safeParse(raw()).success);
});

test('Confluence page links are found and others ignored', () => {
  assert.equal(confluencePageId('https://acme.atlassian.net/wiki/spaces/PAY/pages/123456/Checkout+spec'), '123456');
  assert.equal(confluencePageId('https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=987'), '987');
  assert.equal(confluencePageId('https://example.com/docs'), null);
  assert.deepEqual(
    pageLinks('See https://acme.atlassian.net/wiki/spaces/PAY/pages/12/Spec. Also https://figma.com/x and https://acme.atlassian.net/wiki/spaces/PAY/pages/12/Spec'),
    ['https://acme.atlassian.net/wiki/spaces/PAY/pages/12/Spec'],
  );
});

test('existing tests cover the criteria they are linked to, whatever the model says', () => {
  const answer = raw();
  answer.existing_tests = [
    { ref: 'web-tc-4', verdict: 'outdated', why: 'The limit is 5000 now', traces_to: ['AC-1', 'BR-4'] },
    { ref: 'WEB-TC-99', verdict: 'keep', why: '', traces_to: ['AC-1'] },
  ];
  const d = cleanDesign(answer, ['Visa is accepted', 'Declined cards show an error'], ['Web'], [{ ref: 'WEB-TC-4', criteria: [] }, { ref: 'WEB-TC-5', criteria: [2] }, { ref: 'WEB-TC-6', criteria: [] }]);
  assert.deepEqual(d.analysis.tests, [
    { ref: 'WEB-TC-4', verdict: 'outdated', why: 'The limit is 5000 now', traces_to: ['BR-1'] },
    { ref: 'WEB-TC-5', verdict: 'keep', why: '', traces_to: ['AC-2'] },
  ]);
  assert.equal(checkDesign(d).coverage.find((c) => c.id === 'AC-2')?.cases, 1, 'a linked test covers its criterion');
  assert.equal(checkDesign(d).coverage.find((c) => c.id === 'BR-1')?.cases, 1, 'an outdated one covers nothing');
});

test('lines and titles in other scripts are told apart', () => {
  const answer = raw();
  answer.cases = ['[Web] কার্ডে টাকা দেওয়া যায়', '[Web] ভুল কার্ড ফেরত যায়'].map((title) => ({ ...answer.cases[1], title }));
  assert.equal(cleanDesign(answer, ['কার্ড চলে'], ['Web']).cases.length, 2);
});

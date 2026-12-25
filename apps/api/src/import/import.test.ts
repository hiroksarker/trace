import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseCsv, records } from './csv.js';
import { jiraNumber, jiraStatus, jiraType, planJira, planTestRail } from './mapping.js';

const example = (name: string) => readFileSync(new URL(`../../../../examples/${name}`, import.meta.url), 'utf8');

test('CSV handles quotes, doubled quotes, line breaks, CRLF and a BOM', () => {
  const rows = parseCsv('\ufeffa,b,c\r\n"x, y","say ""hi""","line 1\nline 2"\r\n\r\n1,,3');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['x, y', 'say "hi"', 'line 1\nline 2'], ['1', '', '3']]);
});

test('repeated headers are kept, first value wins for get', () => {
  const { rows } = records('Sprint,Sprint,Name\nS6,S7,x\n,S8,y');
  assert.deepEqual(rows[0].all('Sprint'), ['S6', 'S7']);
  assert.equal(rows[1].get('sprint'), 'S8');
});

test('Jira export maps types, statuses, priorities, criteria, parents and versions', () => {
  const plan = planJira(example('jira-export.csv'));
  const by = Object.fromEntries(plan.items.map((i) => [i.externalKey, i]));
  assert.equal(plan.items.length, 6);
  assert.deepEqual(
    [by['SHOP-1'].type, by['SHOP-2'].type, by['SHOP-4'].type, by['SHOP-5'].type, by['SHOP-6'].type],
    ['epic', 'story', 'bug', 'task', 'task'],
  );
  assert.deepEqual([by['SHOP-2'].status, by['SHOP-3'].status, by['SHOP-4'].status, by['SHOP-6'].status],
    ['in_review', 'todo', 'todo', 'in_progress']);
  assert.equal(by['SHOP-2'].priority, 'urgent');
  assert.deepEqual(by['SHOP-2'].criteria, ['A valid card is charged', 'A declined card shows an error', '3-D Secure opens when the bank asks']);
  assert.deepEqual(by['SHOP-3'].criteria, ['Shoppers can save a card', 'Saved cards show the last four digits']);
  assert.equal(by['SHOP-2'].sprint, 'Sprint 7', 'the latest sprint wins');
  assert.deepEqual(by['SHOP-2'].labels, ['payments', 'web']);
  assert.equal(by['SHOP-2'].parentKey, 'SHOP-1');
  assert.equal(by['SHOP-4'].severity, 'critical');
  assert.equal(by['SHOP-3'].description, 'Quote "remember me" option');
  assert.ok(plan.warnings.some((w) => w.includes('Spike')));
  assert.ok(plan.warnings.some((w) => w.includes('Blocked')));
});

test('a file that is not a Jira export is refused with a reason', () => {
  assert.match(planJira('Name,Email\nx,y').warnings[0], /does not look like a Jira CSV export/);
});

test('TestRail export maps separated steps, single steps, sections and references', () => {
  const plan = planTestRail(example('testrail-export.csv'));
  assert.equal(plan.items.length, 3);
  const [c101, c102, c103] = plan.items;
  assert.deepEqual(c101.steps, [
    { action: 'Enter card 4242', expected: 'Card is accepted' },
    { action: 'Press Pay', expected: 'Order confirmation shows' },
  ]);
  assert.deepEqual(c102.steps, [{ action: 'Pay with a card the bank declines', expected: 'An error says the card was declined' }]);
  assert.deepEqual(c101.tags, ['testrail', 'web/checkout', 'functional', 'high']);
  assert.deepEqual(c102.references, ['SHOP-2', 'SHOP-99']);
  assert.equal(c103.preconditions, 'An order exists');
});

test('custom Jira workflows map by status name and category', () => {
  const cases: [string, string, string][] = [
    ['IN PROD', '', 'done'], ['OBSOLETE', '', 'done'], ['PROD - Backlog', '', 'backlog'],
    ['PROD - Requirements Gathering', '', 'backlog'], ['Ready for UAT', '', 'in_review'], ['QA in Progress', '', 'in_review'],
    ['Ready For Deployment', '', 'in_review'], ['SPEC REVIEW', '', 'todo'], ['On Hold', '', 'in_progress'],
    ['Input needed', '', 'in_progress'], ['Shipped to stores', 'Done', 'done'], ['Waiting room', 'To Do', 'in_progress'],
    ['Something odd', 'In Progress', 'in_progress'], ['Something odd', '', 'backlog'], ['In Review', 'Done', 'done'],
  ];
  for (const [name, cat, want] of cases) assert.equal(jiraStatus(name, cat).status, want, `${name} / ${cat || 'no category'}`);
  assert.equal(jiraStatus('To Do', '').exact, true);
  assert.deepEqual(
    ['Dev Subtask', 'Bug-subtask', 'Initiative', 'Idea'].map((t) => jiraType(t)),
    [{ type: 'task', known: true }, { type: 'bug', known: true }, { type: 'epic', known: true }, { type: 'task', known: false }],
  );
});

test('a Jira workflow status is kept by name; parent keys wait, internal ids are dropped', () => {
  const plan = planJira(
    'Summary,Issue key,Issue Type,Status,Parent,Component/s,Component/s\nShip it,X-1,Story,IN PROD,X-9,Payments,Menu 2.0\nEpic,X-2,Epic,To Do,\nOld,X-3,Task,To Do,10234',
  );
  assert.deepEqual(plan.items[0].components, ['Payments', 'Menu 2.0']);
  assert.deepEqual(plan.items[0].labels, []);
  assert.equal(plan.items[0].state, 'IN PROD');
  assert.equal(plan.items[0].status, 'done');
  // X-9 is not in this file: kept, so the import links it when X-9 is imported.
  assert.equal(plan.items[0].parentKey, 'X-9');
  assert.equal(plan.items[2].parentKey, null);
  assert.ok(plan.warnings.some((w) => w.includes('IN PROD → Done')));
  assert.ok(plan.warnings.some((w) => w.startsWith("1 issue(s) name their parent by Jira's internal id")));
});

test('a Jira number is kept only when the key belongs to the project', () => {
  assert.equal(jiraNumber('PE', 'PE-2048'), 2048);
  assert.equal(jiraNumber('pe', 'PE-7'), 7);
  assert.equal(jiraNumber('SHOP', 'PE-7'), null);
  assert.equal(jiraNumber('PE', 'PE-7-1'), null);
});

test('a Jira issue type keeps its name, and subtask types are spotted by name', () => {
  const plan = planJira(
    'Summary,Issue key,Issue Type,Parent\nCheck it,X-1,QA Subtask,X-9\nAsk,X-2,Customer Ask,\nWrap,X-3,Bug-subtask,X-9\nBig,X-4,Initiative,',
  );
  assert.deepEqual(
    plan.items.map((i) => [i.type, i.issueType?.name, i.issueType?.subtask]),
    [['task', 'QA Subtask', true], ['task', 'Customer Ask', false], ['bug', 'Bug-subtask', true], ['epic', 'Initiative', false]],
  );
  assert.ok(plan.warnings.includes('these issue types have no built-in match, so they are based on Task: Customer Ask'));
});

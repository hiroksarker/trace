import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readEvent, rulesSummary, summaryPrompt, type SummaryInput } from './page.js';

const rel = { id: 'r1', name: 'v1' };
const row = (action: string, changes: Record<string, unknown>, ref: string | null = null) => ({ id: '1', actor: 'Ann', at: '2027-01-01', action, changes, ref });

test('a ticket reads as added to or removed from the release, by id or by the name a sync gives', () => {
  assert.equal(readEvent(row('updated', { release_id: { from: null, to: 'r1' } }, 'WEB-1'), rel, new Map())?.text, 'added');
  assert.equal(readEvent(row('updated', { release_id: { from: 'r1', to: 'r2' } }, 'WEB-1'), rel, new Map())?.text, 'removed');
  assert.equal(readEvent(row('synced', { release: { from: 'v0', to: 'v1' } }, 'WEB-1'), rel, new Map())?.text, 'added');
  assert.equal(readEvent(row('updated', { release_id: { from: 'r2', to: 'r3' } }, 'WEB-1'), rel, new Map()), null);
});

test('a change names its fields and people', () => {
  const e = readEvent(row('updated', { driver_id: { from: null, to: 'u1' }, stage: { from: 'planned', to: 'ready' }, section_body: { from: 'a', to: 'b' } }), rel, new Map([['u1', 'Raj']]));
  assert.deepEqual(e?.changes, [
    { field: 'Driver', from: null, to: 'Raj' },
    { field: 'Stage', from: 'Planned', to: 'Ready to release' },
    { field: 'Section', from: null, to: null },
  ]);
  assert.equal(readEvent(row('approver_added', { userId: 'u1' }), rel, new Map([['u1', 'Raj']]))?.text, 'asked Raj to approve');
});

const input: SummaryInput = {
  name: 'v1', status: 'unreleased', stage: 'testing', releaseDate: '2027-01-10', today: '2027-01-12',
  progress: { todo: 1, inProgress: 1, done: 4, total: 6 }, readiness: { score: 60, verdict: 'no-go', reasons: ['1 failing'] },
  approvers: [{ name: 'Mia', status: 'pending' }, { name: 'Raj', status: 'declined' }],
  epics: [{ title: 'Checkout', done: 2, total: 3 }],
  open: [
    { ref: 'WEB-2', title: 'Total is wrong', type: 'bug', priority: 'high', state: 'To do', assignee: null },
    { ref: 'WEB-3', title: 'Receipt', type: 'story', priority: 'low', state: 'In review', assignee: 'Ann' },
  ],
};

test('the summary counts the work and names what needs attention', () => {
  const s = rulesSummary(input);
  assert.match(s, /66% done: 4 of 6 work items finished, 1 in progress and 1 to do/);
  assert.match(s, /release date, 2027-01-10, has passed/);
  assert.match(s, /1 open high priority item: WEB-2/);
  assert.match(s, /1 open bug: WEB-2/);
  assert.match(s, /Declined by Raj/);
  assert.match(s, /Waiting for approval from Mia/);
  assert.match(rulesSummary({ ...input, epics: [], open: [], approvers: [], progress: { todo: 0, inProgress: 0, done: 0, total: 0 } }), /no work items yet/);
});

test('the prompt carries the facts', () => {
  const p = summaryPrompt(input);
  assert.match(p, /<progress total="6" done="4"/);
  assert.match(p, /- WEB-2 \[bug, high, To do\] Total is wrong/);
});

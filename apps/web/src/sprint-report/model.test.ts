import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { ReportEntry, ReportTeam, SprintReportPage } from '../api';
import { capacityLines, copyReport, delta, lastGroups, percent, planGroups, signed } from './model';

const entry = (ref: string, more: Partial<ReportEntry> = {}): ReportEntry => ({
  ref, title: `Title of ${ref}`, type: 'story', state: 'To do', stage: 'todo', points: 3, priority: 'high', assignee: null, due: null, components: [],
  outcome: 'open', kind: 'planned', committed: true, carriedTimes: 0, ...more,
});
const team: ReportTeam = {
  teamId: 't', name: 'Web & POS', committed: 10, completed: 4,
  velocity: { average: 8, sprints: [{ id: 's6', name: 'Sprint 6', committed: 9, completed: 8 }] },
  capacity: {
    points: 20, source: 'team', remaining: { planned: 8, actual: 16 },
    rows: [
      { id: 'carryover', planned: 0, actual: 0, taken: 0, share: 0, target: null, over: false },
      { id: 'planned', planned: 10, actual: 4, taken: 10, share: 50, target: null, over: false },
      { id: 'bug', planned: 2, actual: 0, taken: 3, share: 15, target: 10, over: true },
      { id: 'unplanned', planned: 0, actual: 0, taken: 0, share: 0, target: 20, over: false },
    ],
  },
  last: null,
  plan: { points: 13, done: 4, unsized: 0, items: [entry('WEB-1', { title: '<img src=x onerror=alert(1)> a|b' }), entry('WEB-2', { outcome: 'removed' })] },
  people: [], highlights: [{ tone: 'warn', text: 'Look here' }], notes: 'First\nSecond',
};
const page = {
  sprints: [], teams: [], kept: null,
  settings: { sections: [{ id: 'plan', on: true }, { id: 'capacity', on: true }, { id: 'highlights', on: false }, { id: 'notes', on: true }], columns: ['points'], velocityWindow: 3, bugQuery: '', bugTarget: 10, unplannedTarget: 20 },
  report: { sprint: { id: 's7', name: 'Sprint 7', goal: 'Pay by card', goalOutcome: null, state: 'active', startsOn: '2026-12-16', endsOn: '2026-12-29' }, teams: [team], total: { committed: 10, completed: 4, points: 13, items: 1 }, shared: [] },
} as SprintReportPage;

test('the capacity table compares actual with planned, and a row with nothing planned has no percentage', () => {
  const by = Object.fromEntries(capacityLines(team).map((l) => [l.id, l]));
  assert.equal(delta(by.planned), -6);
  assert.equal(percent(by.planned), 40);
  assert.equal(percent(by.unplanned), null);
  assert.equal(delta(by.remaining), null);
  assert.equal(by.bug.hint, '3 came in, 15% of capacity');
  assert.equal(signed(-6), '−6');
});

test('tickets are grouped by what planning needs first', () => {
  assert.deepEqual(planGroups(team.plan.items).map((g) => g.id), ['planned', 'removed']);
  assert.deepEqual(lastGroups([entry('A-1', { outcome: 'done' }), entry('A-2', { outcome: 'carried' })]).map((g) => g.id), ['left', 'done']);
});

test('a copied report follows the sections chosen, and titles stay text', () => {
  const { html, text } = copyReport(page, [team], 'https://trace.example.com');
  assert.ok(html.indexOf('This sprint') < html.indexOf('Capacity'), "in the project's order");
  assert.ok(!html.includes('Look here'), 'a hidden section is left out');
  assert.ok(!html.includes('<img'), 'markup in a title is escaped');
  assert.match(html, /<a href="https:\/\/trace\.example\.com\/\?item=WEB-1">WEB-1<\/a>/);
  assert.match(html, /<li>Second<\/li>/);
  assert.match(text, /\| \[WEB-1\]\(https:\/\/trace\.example\.com\/\?item=WEB-1\) \| <img src=x onerror=alert\(1\)> a\\\|b \| 3 \|/);
  assert.match(text, /Goal: Pay by card/);
});

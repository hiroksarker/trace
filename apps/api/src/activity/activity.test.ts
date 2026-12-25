import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanFileName, excerpt, formatDuration, idsIn, mentionsIn, parseDuration, readHistory, undoOf } from './activity.js';

const ANA = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';

test('mentions are read once each, and only when they name a person', () => {
  assert.deepEqual(mentionsIn(`@[Ana](user:${ANA}) and @[Ben](user:${BEN}), then @[Ana](user:${ANA}) again`), [ANA, BEN]);
  assert.deepEqual(mentionsIn('@ana, a@b.c, @[Ana](user:nope) and [x](https://e.com)'), []);
});

test('an excerpt is one plain line', () => {
  assert.equal(excerpt(`## Hi @[Ana](user:${ANA})\n\n- **see** [the doc](https://e.com)\n![shot](attachment:x)`), 'Hi @Ana see the doc [picture]');
  assert.equal([...excerpt('🎉'.repeat(200), 10)].length, 10);
  assert.equal(excerpt('| Case | Result |\n| --- | --- |\n| Valid card | Passed |'), 'Case, Result Valid card, Passed');
  assert.equal(excerpt('- [x] Agree it\n\n> [!INFO]\n> Read this'), 'Agree it Read this');
});

test('durations use Jira working time', () => {
  for (const [text, minutes] of [['2h 30m', 150], ['1d', 480], ['1w 1d', 2880], ['1.5h', 90], ['45M', 45], ['2h30m', 150]] as const) {
    assert.equal(parseDuration(text), minutes, text);
  }
  for (const bad of ['', '0m', '3', 'soon', '2h later', '-1h']) assert.equal(parseDuration(bad), null, bad);
  assert.equal(formatDuration(2880 + 90), '1w 1d 1h 30m');
  assert.equal(formatDuration(0), '0m');
});

test('file names lose folders and control characters', () => {
  assert.equal(cleanFileName('../../etc/pass\u0000wd.txt'), 'passwd.txt');
  assert.equal(cleanFileName('C:\\x\\shot.png'), 'shot.png');
  assert.equal(cleanFileName('///'), 'file');
});

test('history reads as field changes with names, not ids', () => {
  const at = '2026-12-22T10:00:00Z';
  const rows = [
    { actor: 'ana@x.co', action: 'updated', at, changes: { status: { from: 'backlog', to: 'todo' }, state: { from: 'BACKLOG', to: 'Input needed' }, note: { from: null, to: 'Waiting on PM' } } },
    { actor: 'ana@x.co', action: 'updated', at, changes: { assignee_id: { from: ANA, to: BEN }, due_date: { from: '2026-12-25', to: null } } },
    { actor: 'ana@x.co', action: 'updated', at, changes: { 'field:UAT Assignee': { from: null, to: 'Ben' }, estimate_minutes: { from: null, to: 150 }, sprint_id: { from: null, to: '33333333-3333-4333-8333-333333333333' } } },
    { actor: 'ana@x.co', action: 'attachment_added', at, changes: { file: 'a.png' } },
    { actor: 'ana@x.co', action: 'commented', at, changes: { excerpt: 'x' } },
  ];
  assert.deepEqual(idsIn(rows).sort(), [ANA, BEN, '33333333-3333-4333-8333-333333333333']);
  const [state, fields, custom, file, ...rest] = readHistory(rows, new Map([[ANA, 'Ana'], [BEN, 'Ben']]), new Set(['UAT Assignee']));
  assert.deepEqual(state.changes, [{ field: 'Status', kind: 'status', from: 'BACKLOG', to: 'Input needed' }]);
  assert.equal(state.note, 'Waiting on PM');
  assert.deepEqual(fields.changes, [
    { field: 'Assignee', kind: 'person', from: 'Ana', to: 'Ben' },
    { field: 'Due date', kind: 'text', from: '2026-12-25', to: null },
  ]);
  assert.deepEqual(custom.changes.map((c) => [c.field, c.kind, c.to]), [['UAT Assignee', 'person', 'Ben'], ['Original estimate', 'text', '2h 30m'], ['Sprint', 'text', '(removed)']]);
  assert.equal(file.text, 'added an attachment: a.png');
  assert.equal(rest.length, 0, 'comments are not history');
});

test('a change is taken back whole, in the words of an edit', () => {
  const row = (changes: Record<string, unknown>, action = 'updated') => ({ id: '1', actor: 'ana@x.co', action, changes, at: '2026-12-23T10:00:00Z' });
  // The status brings its stage, resolution and note along; Trace works those out again.
  assert.deepEqual(undoOf(row({
    state: { from: 'In QA', to: 'Done' }, status: { from: 'in_review', to: 'done' }, resolution: { from: null, to: 'Done' }, note: { from: null, to: 'ok' },
  })), { edit: { state: 'In QA' } });
  assert.deepEqual(undoOf(row({
    assignee_id: { from: ANA, to: BEN }, due_date: { from: null, to: '2027-01-02' }, labels: { from: null, to: ['x'] }, estimate_minutes: { from: 150, to: null },
    description: { from: null, to: 'x' }, 'field:Region': { from: 'EU', to: null }, parent_id: { from: BEN, to: null },
  })), { edit: { assigneeId: ANA, dueDate: null, labels: [], estimate: '150m', description: '', fields: { Region: 'EU' } }, parentId: BEN });
  assert.equal(undoOf(row({ minutes: 30 }, 'work_logged')), null);
  assert.equal(undoOf(row({ links: { from: null, to: 'WEB-2' }, title: { from: 'a', to: 'b' } })), null, 'all of it or none');
  assert.equal(undoOf(row({ severity: { from: null, to: 'major' } })), null, 'an edit can not empty a severity');
  assert.equal(undoOf(row({ 'field:Owner': { from: 'Ana', to: 'Ben' } }), new Set(['Owner'])), null);
  assert.deepEqual(readHistory([row({ title: { from: 'a', to: 'b' } }), row({ file: 'a.png' }, 'attachment_added')], new Map()).map((h) => h.undoable), [true, false]);
});

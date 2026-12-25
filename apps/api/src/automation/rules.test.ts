import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile } from '../query/tql.js';
import { fill, LIBRARY, matchTrigger, parseRule, triggerLabel } from './rules.js';

const INSTALL = '7b0c1f1e-3a52-4bb5-9a3e-2f4a8c9d1e00';
const opts = { userId: 'u1', now: new Date('2026-12-19T12:00:00Z') };

test('every library rule is valid, with its TQL compiling', () => {
  for (const entry of LIBRARY) {
    const raw = JSON.parse(JSON.stringify(entry.rule).replaceAll('{{install}}', INSTALL));
    const rule = parseRule(raw);
    if (rule.condition) compile(rule.condition, opts);
    if (rule.trigger.on === 'schedule') compile(rule.trigger.query, opts);
    for (const a of rule.actions) if (a.do === 'set' && a.if) compile(a.if, opts);
    assert.equal(entry.needsApp ?? false, rule.actions.some((a) => a.do === 'notify'), entry.id);
  }
  assert.equal(new Set(LIBRARY.map((e) => e.id)).size, LIBRARY.length);
});

test('rules that cannot work are refused with a plain reason', () => {
  const base = { name: 'x', actions: [{ do: 'set', fields: { priority: 'high' } }] };
  assert.throws(() => parseRule({ ...base, trigger: { on: 'run.completed' } }), /has no item to change/);
  assert.throws(() => parseRule({ ...base, trigger: { on: 'test.failed' }, condition: 'type = bug' }), /has no item to change/);
  assert.throws(() => parseRule({ name: 'x', trigger: { on: 'item.created' }, actions: [] }), /at least 1|too_small|>=1/i);
  assert.throws(() => parseRule({ name: 'x', trigger: { on: 'item.created' }, actions: [{ do: 'set', fields: {} }] }), /set at least one field/);
  assert.throws(() => parseRule({ ...base, trigger: { on: 'schedule', every: 'week', query: 'type = bug' } }));
  assert.throws(() => parseRule({ ...base, trigger: { on: 'item.created' }, extra: 1 }));
  const ok = parseRule({ name: ' Close ', projects: ['web'], trigger: { on: 'item.transitioned', to: 'Done' }, actions: [{ do: 'create', title: 'Retest {{ref}}' }] });
  assert.equal(ok.name, 'Close');
  assert.deepEqual(ok.projects, ['WEB']);
  assert.deepEqual(ok.actions[0], { do: 'create', type: 'task', title: 'Retest {{ref}}', underItem: false });
});

const updated = (changes: Record<string, { from: unknown; to: unknown }>) => ({ type: 'work_item.updated', data: { changes } });

test('triggers match the events they are for', () => {
  assert.ok(matchTrigger({ on: 'item.created' }, { type: 'defect.created', data: {} }));
  assert.ok(!matchTrigger({ on: 'item.created' }, updated({ title: { from: 'a', to: 'b' } })));

  assert.ok(matchTrigger({ on: 'item.changed', fields: [] }, updated({ title: { from: 'a', to: 'b' } })));
  assert.ok(matchTrigger({ on: 'item.changed', fields: ['assignee'] }, updated({ assignee_id: { from: null, to: 'u' } })));
  assert.ok(!matchTrigger({ on: 'item.changed', fields: ['priority'] }, updated({ title: { from: 'a', to: 'b' } })));

  const moved = updated({ status: { from: 'in_progress', to: 'done' }, state: { from: 'In Progress', to: 'Closed' } });
  assert.ok(matchTrigger({ on: 'item.transitioned', to: '' }, moved));
  assert.ok(matchTrigger({ on: 'item.transitioned', to: 'done' }, moved));
  assert.ok(matchTrigger({ on: 'item.transitioned', to: 'closed' }, moved));
  assert.ok(!matchTrigger({ on: 'item.transitioned', to: 'In review' }, moved));
  assert.ok(matchTrigger({ on: 'item.transitioned', to: 'In progress' }, updated({ status: { from: 'todo', to: 'in_progress' } })));
  assert.ok(!matchTrigger({ on: 'item.transitioned', to: '' }, updated({ priority: { from: 'low', to: 'high' } })));

  assert.ok(matchTrigger({ on: 'item.assigned' }, updated({ assignee_id: { from: null, to: 'u' } })));
  assert.ok(!matchTrigger({ on: 'item.assigned' }, updated({ assignee_id: { from: 'u', to: null } })));

  const run = (counts: Record<string, number>, failed: string[]) => ({ type: 'test_run.completed', data: { counts, failed } });
  assert.ok(matchTrigger({ on: 'run.completed', onlyFailed: true }, run({ passed: 3, failed: 1 }, ['WEB-TC-1'])));
  assert.ok(!matchTrigger({ on: 'run.completed', onlyFailed: true }, run({ passed: 3 }, [])));
  assert.ok(matchTrigger({ on: 'run.completed', onlyFailed: false }, run({ passed: 3 }, [])));
  assert.ok(matchTrigger({ on: 'test.failed' }, { type: 'test_result.failed', data: {} }));
  assert.ok(!matchTrigger({ on: 'schedule', every: 'hour', query: 'type = bug' }, { type: 'work_item.created', data: {} }));
});

test('templates fill known variables and leave unknown ones visible', () => {
  assert.equal(fill('{{ref}} "{{ title }}" by {{actor}} {{nope}}', { ref: 'WEB-3', title: 'Pay', actor: null }), 'WEB-3 "Pay" by  {{nope}}');
});

test('triggers read as plain English', () => {
  assert.equal(triggerLabel({ on: 'item.transitioned', to: 'Done' }), 'Moved to Done');
  assert.equal(triggerLabel({ on: 'item.changed', fields: ['due_date', 'priority'] }), 'due date, priority changed');
  assert.equal(triggerLabel({ on: 'schedule', every: '15m', query: 'type = bug' }), 'Every 15 minutes: type = bug');
});

test('TQL has SLA fields and dates in the future', () => {
  const q = compile('due < +2d AND statuschanged <= -4h AND subtasksdone = true', opts);
  assert.match(q.where, /w\.due_date < \$1/);
  assert.equal(q.params[0], '2026-12-21T12:00:00.000Z');
  assert.equal(q.params[1], '2026-12-19T08:00:00.000Z');
  assert.match(q.where, /h\.changes \? 'status'/);
  assert.match(q.where, /c\.status <> 'done'/);
});

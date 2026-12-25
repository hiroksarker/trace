import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hierarchyProblem, LINK_LABELS, parseLinkLabel } from './links.js';

test('link labels read both ways, and symmetric ones once', () => {
  assert.deepEqual(parseLinkLabel('is blocked by'), { type: 'blocks', outward: false });
  assert.deepEqual(parseLinkLabel('Blocks'), { type: 'blocks', outward: true });
  assert.deepEqual(parseLinkLabel('has bug'), { type: 'found_in', outward: false });
  assert.deepEqual(parseLinkLabel('found_in'), { type: 'found_in', outward: true });
  assert.equal(LINK_LABELS.filter((l) => l.label === 'relates to').length, 1);
  assert.throws(() => parseLinkLabel('loves'), /not a link type/);
});

const epic = { ref: 'WEB-1', type: 'epic', subtask: false };
const story = { ref: 'WEB-2', type: 'story', subtask: false };
const sub = { ref: 'WEB-3', type: 'task', subtask: true };

test('the hierarchy is epic, then story, task or bug, then subtask', () => {
  assert.equal(hierarchyProblem({ type: 'story', subtask: false, typeName: 'story' }, epic), null);
  assert.equal(hierarchyProblem({ type: 'task', subtask: true, typeName: 'qa subtask' }, story), null);
  assert.equal(hierarchyProblem({ type: 'bug', subtask: false, typeName: 'bug' }, story), null, 'a bug found in a story');
  assert.match(hierarchyProblem({ type: 'story', subtask: false, typeName: 'story' }, story)!, /goes under an epic/);
  assert.match(hierarchyProblem({ type: 'epic', subtask: false, typeName: 'epic' }, epic)!, /no parent/);
  assert.match(hierarchyProblem({ type: 'task', subtask: true, typeName: 'subtask' }, epic)!, /not an epic/);
  assert.match(hierarchyProblem({ type: 'bug', subtask: false, typeName: 'bug' }, sub)!, /is a subtask/);
});

test('a type above epics holds epics and sits at the top', () => {
  const initiative = { ref: 'WEB-9', type: 'epic', subtask: false, top: true };
  assert.equal(hierarchyProblem({ type: 'epic', subtask: false, typeName: 'epic' }, initiative), null);
  assert.match(hierarchyProblem({ type: 'story', subtask: false, typeName: 'story' }, initiative)!, /only epics go under WEB-9/);
  assert.match(hierarchyProblem({ type: 'epic', subtask: false, typeName: 'initiative', top: true }, initiative)!, /sits at the top/);
  assert.match(hierarchyProblem({ type: 'epic', subtask: false, typeName: 'initiative', top: true }, epic)!, /sits at the top/);
});

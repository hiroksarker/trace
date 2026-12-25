import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refinementGaps, retroActions, suggestedOutcome } from './scrum.js';

test('a backlog item is ready once it has a size, a description and, for a story, criteria', () => {
  assert.deepEqual(refinementGaps({ type: 'story', story_points: null, description: '  ', criteria_count: 0 }), ['points', 'description', 'criteria']);
  assert.deepEqual(refinementGaps({ type: 'story', story_points: 3, description: 'As a shopper…', criteria_count: 2 }), []);
  // Zero points is a size, not a missing one.
  assert.deepEqual(refinementGaps({ type: 'story', story_points: 0, description: 'x', criteria_count: 1 }), []);
  // Tasks and bugs don't need acceptance criteria.
  assert.deepEqual(refinementGaps({ type: 'bug', story_points: 2, description: 'Steps: …', criteria_count: 0 }), []);
  assert.deepEqual(refinementGaps({ type: 'task', story_points: undefined, description: 'x' }), ['points']);
});

test('the review is offered met, partly or not met from what the sprint finished', () => {
  const r = (committedPoints: number, completedPoints: number, done: number, open: number) =>
    suggestedOutcome({ committedPoints, completedPoints, completed: Array(done).fill(0), carried: Array(open).fill(0) });
  assert.equal(r(10, 10, 4, 0), 'met');
  assert.equal(r(10, 12, 5, 0), 'met');
  // Points all done but an unsized item left open is not a full yes.
  assert.equal(r(10, 10, 4, 1), 'partly');
  assert.equal(r(10, 6, 3, 2), 'partly');
  assert.equal(r(10, 2, 1, 4), 'not_met');
  // A team that doesn't size counts items.
  assert.equal(r(0, 0, 3, 1), 'partly');
  assert.equal(r(0, 0, 0, 0), 'not_met');
});

test('retrospective improvements come one per line, without list markers or repeats', () => {
  assert.deepEqual(
    retroActions('- Pair on the payment work\n\n* Keep stand-up to 15 minutes\n1. pair on the payment work\n[ ] Write the test first\n  2) Review PRs within a day  '),
    ['Pair on the payment work', 'Keep stand-up to 15 minutes', 'Write the test first', 'Review PRs within a day'],
  );
  assert.deepEqual(retroActions('   \n'), []);
  assert.equal(retroActions(Array.from({ length: 15 }, (_, i) => `Action ${i}`).join('\n')).length, 10);
});

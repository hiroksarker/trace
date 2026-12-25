import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanOptions } from './transitions.js';

test('check options keep known lists, trimmed, without blanks or repeats', () => {
  assert.deepEqual(cleanOptions({ skipTitles: [' [PROD] ', '[PROD]', ''], links: ['is blocked by'], fields: [], other: ['x'], checklists: 'no' }), {
    skipTitles: ['[PROD]'],
    links: ['is blocked by'],
  });
  assert.deepEqual(cleanOptions(null), {});
});

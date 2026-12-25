import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASSIST_KINDS, assistPrompt } from './assist.js';

test('the prompt carries the ticket and its talk, with people by name', () => {
  const input = {
    ref: 'WEB-1', title: 'Pay', description: 'As a user', status: 'Input needed', dueDate: null, criteria: ['Card is charged'],
    subtasks: [{ title: 'ETL', state: 'Done' }], comments: [{ author: 'Ana', body: '@[Ben](user:22222222-2222-4222-8222-222222222222) is this deferred?' }], me: 'Ben',
  };
  const prompt = assistPrompt('reply', input);
  assert.match(prompt, /<comment by="Ana">\n@Ben is this deferred\?/);
  assert.match(prompt, /- \[Done\] ETL/);
  assert.match(prompt, /Write Ben's reply/);
  assert.equal(new Set(ASSIST_KINDS.map((k) => assistPrompt(k, input))).size, ASSIST_KINDS.length);
});

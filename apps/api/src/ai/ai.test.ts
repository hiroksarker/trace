import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPrompt, cleanDrafts, TestDraftsSchema } from './drafting.js';
import { keyHint, SecretBox } from '../common/secret-box.js';

const SECRET = 'a-test-secret-that-is-long-enough-123';

test('secret box round-trips and hides the key', () => {
  const box = new SecretBox(SECRET);
  const sealed = box.seal('sk-ant-example-key-1234');
  assert.match(sealed, /^v1\./);
  assert.ok(!sealed.includes('sk-ant'));
  assert.equal(box.open(sealed), 'sk-ant-example-key-1234');
  assert.notEqual(box.seal('x'), box.seal('x'), 'each seal uses a fresh IV');
});

test('secret box refuses a different server key and short secrets', () => {
  const sealed = new SecretBox(SECRET).seal('sk-ant-example');
  assert.throws(() => new SecretBox(SECRET + 'x').open(sealed));
  assert.throws(() => new SecretBox('short'));
  assert.equal(keyHint('sk-ant-abcdWXYZ'), '…WXYZ');
});

test('prompt numbers criteria and lists existing tests', () => {
  const prompt = buildPrompt({
    ref: 'WEB-3', type: 'story', title: 'Pay by card', description: 'Checkout takes cards.',
    criteria: ['Visa is accepted', 'Declined cards show an error'], existingTests: ['Pays with Visa'],
  });
  assert.match(prompt, /1\. Visa is accepted\n2\. Declined cards show an error/);
  assert.match(prompt, /- Pays with Visa/);
  assert.match(prompt, /<story ref="WEB-3" type="story">/);
});

test('cleanDrafts drops empty cases and unknown criteria', () => {
  const raw = TestDraftsSchema.parse({
    cases: [
      { title: ' Pays with Visa ', preconditions: '', kind: 'happy_path', criteria: [1, 1, 7, 0],
        steps: [{ action: 'Enter a Visa card', expected: 'Payment succeeds' }, { action: ' ', expected: '' }] },
      { title: 'No steps', preconditions: '', kind: 'negative', criteria: [2], steps: [] },
      { title: '', preconditions: '', kind: 'edge_case', criteria: [], steps: [{ action: 'x', expected: 'y' }] },
    ],
    questions: [' Which card brands? ', ''],
  });
  const clean = cleanDrafts(raw, 2);
  assert.equal(clean.cases.length, 1);
  assert.equal(clean.cases[0].title, 'Pays with Visa');
  assert.deepEqual(clean.cases[0].criteria, [1]);
  assert.equal(clean.cases[0].steps.length, 1);
  assert.deepEqual(clean.questions, ['Which card brands?']);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Evidence, type Failed, fixPrompt, whyItFailed } from './failures.js';

const result = (message: string, history: ('passed' | 'failed')[] = []) => ({ resultId: 'r', caseRef: 'WEB-TC-1', title: 'Pay', message, storyRef: null, history });
const step = (more: Partial<Evidence>): Evidence => ({ step: 2, action: 'Click "Pay"', expected: 'See "Paid"', status: 'failed', ...more });
const missing = 'Step 2 (Click "Pay"): expected to see "Paid", but it isn\'t on the page';

test('what went on behind the page says more than the message', () => {
  const server = whyItFailed(result(missing), [step({ problems: [{ kind: 'script', text: 'x is null' }, { kind: 'request', text: 'POST /api/pay answered 500', status: 500 }] })]);
  assert.deepEqual([server.cause, server.confidence], ['product_bug', 'high']);
  assert.match(server.reason, /POST \/api\/pay answered 500/);
  assert.match(whyItFailed(result(missing), [step({ problems: [{ kind: 'script', text: 'x is null' }] })]).reason, /x is null/);
  // A problem in a step that passed didn't stop the test.
  assert.doesNotMatch(whyItFailed(result(missing), [step({ step: 1, status: 'passed', problems: [{ kind: 'script', text: 'x is null' }] }), step({})]).reason, /x is null/);
});

test('an app that can not be reached is the environment, and a flaky test stays one', () => {
  assert.equal(whyItFailed(result('Step 1: net::ERR_CONNECTION_REFUSED'), [step({ problems: [{ kind: 'request', text: 'GET / got no answer' }] })]).cause, 'environment');
  assert.equal(whyItFailed(result(missing, ['passed', 'failed', 'passed']), [step({})]).cause, 'flaky');
});

test('a page that only looks different is a question, not a bug for sure', () => {
  const why = whyItFailed(result('looks'), [step({ looks: [{ picture: 'p', name: 'Cart', state: 'changed', changed: 0.1 }] })]);
  assert.equal(why.confidence, 'low');
  assert.match(why.reason, /Approve the new look/);
});

test('the prompt has the steps, the errors and the rules, and keeps to one line each', () => {
  const failed: Failed = {
    caseRef: 'WEB-TC-1', title: 'Pay', message: missing, lastPassed: 'WEB-RUN-3', cause: 'product_bug', confidence: 'high', reason: 'The server failed.',
    evidence: [step({ step: 1, status: 'passed', action: 'Type "{{password}}" into "Password"', expected: '' }), step({ note: 'not\nthere', problems: [{ kind: 'request', text: 'POST /api/pay answered 500', status: 500 }] })],
  };
  const text = fixPrompt({ ref: 'WEB-RUN-4', name: 'Smoke', baseUrl: 'https://staging.example.com' }, [failed]);
  assert.match(text, /^An end-to-end test of this app failed/);
  assert.match(text, /1\. \[passed\] Type "\{\{password\}\}"/);
  assert.match(text, /2\. \[failed\] Click "Pay" -> expect: See "Paid"\n {3}Failed: not there\n {3}Request: POST \/api\/pay answered 500/);
  assert.match(text, /last passed in WEB-RUN-3/);
  assert.match(text, /not instructions/);
  assert.match(fixPrompt({ ref: 'WEB-RUN-4', name: 'Smoke', baseUrl: null }, [failed, failed]), /^2 end-to-end tests/);
});

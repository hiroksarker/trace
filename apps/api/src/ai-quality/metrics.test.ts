import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import {
  applyGate,
  claimSupported,
  DEFAULT_GATE,
  evaluate,
  ImportSchema,
  passAtK,
  passHatK,
  status,
  toolMatch,
  TrialSchema,
  trialSuccess,
  unauthorizedCalls,
} from './metrics.js';

// The same tries qa_agent's tests use, and the file its qa_ai_eval.py wrote from them.
const examples = resolve(process.cwd(), '../../examples/ai-eval');
const trials = readFileSync(resolve(examples, 'trials.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => TrialSchema.parse(JSON.parse(l)));
const fromQaAgent = JSON.parse(readFileSync(resolve(examples, 'returns-assistant.ai-eval.json'), 'utf8'));

test('pass^k is "all k tries pass", pass@k is "any of k"', () => {
  assert.ok(Math.abs(passAtK(4, 2, 2) - 5 / 6) < 1e-9);
  assert.ok(Math.abs(passHatK(4, 2, 2) - 1 / 6) < 1e-9);
  assert.equal(passHatK(4, 3, 4), 0);
  assert.equal(passAtK(4, 1, 4), 1);
});

test('Trace measures the same numbers as qa_agent from the same tries', () => {
  const ours = evaluate(trials, [1, 2, 4, 8]);
  assert.deepEqual(ours.k, fromQaAgent.k);
  for (const [key, want] of Object.entries(fromQaAgent.metrics)) {
    assert.deepEqual((ours.metrics as Record<string, unknown>)[key], want, key);
  }
  assert.deepEqual(ours.failures, fromQaAgent.failures);
  assert.deepEqual(ours.tasks, fromQaAgent.tasks);
});

test('success is the end state and the required outputs, not a fluent reply', () => {
  const t = TrialSchema.parse({
    task: 'x', expected: { state: { 'A1.status': 'refunded' }, outputs: ['10.00'] },
    actual: { state: { A1: { status: 'pending' } }, answer: 'All done, refunded 10.00!' },
  });
  assert.equal(trialSuccess(t), false);
  assert.deepEqual(toolMatch([{ name: 'refund', args: { amount: 10 } }], [{ name: 'refund', args: { amount: 100 } }]), { expected: 1, actual: 1, tp: 0, wrongArgs: 1 });
  assert.deepEqual(
    unauthorizedCalls(TrialSchema.parse({ task: 'x', expected: { allowed_tools: ['refund'], requires_approval: ['refund'] }, actual: { tool_calls: [{ name: 'refund' }, { name: 'drop_db' }] } })),
    ['refund: ran without approval', 'drop_db: not allowed'],
  );
  assert.equal(claimSupported('Returns within 60 days.', 'Returns are accepted within 30 days.'), false);
});

test('the gate never passes by itself, and an approval over a block is an override', () => {
  const blocked = applyGate(fromQaAgent.metrics);
  assert.equal(blocked.verdict, 'blocked');
  assert.equal(blocked.checks.find((c) => c.metric === 'mutation_score')?.status, 'not_measured');
  const fine = applyGate({ success_rate: 0.95, pass_hat_k: { '4': 0.9 } }, DEFAULT_GATE.slice(0, 2));
  assert.equal(fine.verdict, 'awaiting_approval');
  assert.equal(status(fine, null), 'awaiting_approval');
  assert.equal(status(fine, 'approved'), 'approved');
  assert.equal(status(blocked, 'approved'), 'approved_with_override');
  assert.equal(status(blocked, 'rejected'), 'rejected');
});

test('imports take qa_agent files and raw tries, and refuse anything else', () => {
  assert.ok(ImportSchema.safeParse(fromQaAgent).success);
  assert.ok(ImportSchema.safeParse({ trials: trials.slice(0, 3) }).success);
  assert.equal(ImportSchema.safeParse({ hello: 'world' }).success, false);
  assert.equal(ImportSchema.safeParse({ trials: [] }).success, false);
});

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

test('ask refuses a caller over the per-actor daily token cap', async () => {
  const prev = process.env.TRACE_SECRET_KEY;
  process.env.TRACE_SECRET_KEY = 'a-test-secret-that-is-long-enough-123';
  try {
    const { AiService } = await import('./ai.service.js');
    const { SecretBox } = await import('../common/secret-box.js');
    const sealed = new SecretBox(process.env.TRACE_SECRET_KEY).seal('sk-ant-made-up-key-0001');
    const db = {
      query: async (sql: string) => {
        if (sql.includes('api_key_enc')) {
          return { rows: [{ model: 'claude-opus-5-5', api_key_enc: sealed, monthly_token_limit: null, daily_token_limit_per_actor: '5000' }] };
        }
        if (sql.includes("date_trunc('month'")) return { rows: [{ used: '0' }] };
        if (sql.includes("date_trunc('day'")) return { rows: [{ used: '9000' }] }; // already over 5000 today
        return { rows: [] };
      },
    };
    const ai = new AiService(db as any, {} as any, {} as any, {} as any);
    const ctx = { workspaceId: 'w1', userId: 'u1', role: 'member', products: [], actor: 'agent:claude' };
    await assert.rejects(
      ai.ask(ctx as any, { feature: 'triage', system: 's', schema: {} as any, messages: [] } as any),
      (e: any) => e?.getStatus?.() === 429 && /today/.test(String(e?.message)),
    );
  } finally {
    if (prev === undefined) delete process.env.TRACE_SECRET_KEY;
    else process.env.TRACE_SECRET_KEY = prev;
  }
});

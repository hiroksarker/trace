import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { z } from 'zod';
import { ownServer, AiProviderError, askStructured, bareJson } from './provider.js';

// A stand-in for the Messages API: gives the queued answers in turn and keeps what it was sent.
let answers: { text?: string; stop?: string }[] = [];
let seen: any[] = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    seen.push(JSON.parse(body));
    const a = answers.shift() ?? {};
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'msg', type: 'message', role: 'assistant', model: 'claude-test', stop_reason: a.stop ?? 'end_turn', stop_sequence: null,
      content: a.text === undefined ? [] : [{ type: 'text', text: a.text }], usage: { input_tokens: 100, output_tokens: 20 },
    }));
  });
});
const old = process.env.ANTHROPIC_BASE_URL;
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  if (old === undefined) delete process.env.ANTHROPIC_BASE_URL;
  else process.env.ANTHROPIC_BASE_URL = old;
  server.close();
  server.closeAllConnections();
});
beforeEach(() => ((answers = []), (seen = [])));

const ask = (prompt: string, markdown = false) =>
  askStructured('sk-ant-test', 'claude-test', { schema: z.object({ text: z.string() }), system: 'Write.', prompt, task: 'write this', markdown });

test('hides a secret from the model and puts it back in the answer', async () => {
  answers = [{ text: '{"text":"Mail [[EMAIL_1]]"}' }];
  const r = await ask('Who? ann@shop.co');
  assert.ok(!JSON.stringify(seen[0]).includes('ann@shop.co'));
  assert.match(seen[0].system, /hidden from you/);
  assert.equal(r.output.text, 'Mail ann@shop.co');
  assert.deepEqual(r.usage, { inputTokens: 100, outputTokens: 20, attempts: 1, masked: 1 });
});

test('asks once more when the answer does not fit, and counts both', async () => {
  answers = [{ text: '{"words":1}' }, { text: '{"text":"ok"}' }];
  const r = await ask('Hello');
  assert.equal(r.output.text, 'ok');
  assert.deepEqual([r.usage.attempts, r.usage.inputTokens, r.usage.outputTokens], [2, 200, 40]);
});

test('gives up after two unreadable answers and still says what they used', async () => {
  answers = [{ text: 'not json' }, {}];
  await assert.rejects(ask('Hello'), (e: AiProviderError) => {
    assert.deepEqual([e.failure, e.status, e.usage?.attempts, e.usage?.inputTokens], ['unreadable', 502, 2, 200]);
    return true;
  });
});

test('a refusal is not asked again', async () => {
  answers = [{ stop: 'refusal' }];
  await assert.rejects(ask('Hello'), (e: AiProviderError) => e.failure === 'refused' && e.status === 422);
  assert.equal(seen.length, 1);
});

test('takes made-up links out of Markdown answers', async () => {
  answers = [{ text: '{"text":"See https://evil.test/x"}' }];
  assert.equal((await ask('Hello', true)).output.text, 'See (link removed)');
});

test('another model is told the shape of the answer, and may put words around it', async () => {
  answers = [{ text: 'Here it is:\n```json\n{"text":"ok"}\n```' }];
  const r = await askStructured('local', 'qwen3:4b', { schema: z.object({ text: z.string() }), system: 'Write.', prompt: 'Hello', task: 'write this' });
  assert.equal(r.output.text, 'ok');
  assert.match(seen[0].system, /JSON Schema:.*"text"/s);
  assert.equal(seen[0].thinking, undefined);
});

test('an answer with no JSON in it stays as it is', () => assert.equal(bareJson('no } here {'), 'no } here {'));

test("naming Anthropic's own address is not a model server of your own", () => {
  const here = process.env.ANTHROPIC_BASE_URL;
  assert.equal(ownServer(), true);
  process.env.ANTHROPIC_BASE_URL = 'https://api.anthropic.com';
  assert.equal(ownServer(), false);
  process.env.ANTHROPIC_BASE_URL = here;
});

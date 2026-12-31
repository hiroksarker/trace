// Puts a made-up list of test cases on a ticket, as Trace would, to try the app without Trace.
//   node try.mjs <connection code> WEB-7
import { createHmac } from 'node:crypto';

const [code, issue] = process.argv.slice(2);
if (!code?.startsWith('trace1.') || !issue) {
  console.error('Usage: node try.mjs <connection code> <ticket, such as WEB-7>');
  process.exit(1);
}
const { u, k } = JSON.parse(Buffer.from(code.slice(7), 'base64url'));
const send = async (message) => {
  const body = JSON.stringify(message);
  const time = String(Date.now());
  const mark = createHmac('sha256', Buffer.from(k, 'base64')).update(`${time}.${body}`).digest('hex');
  const res = await fetch(u, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-webtrigger-timestamp': time, 'x-webtrigger-signature': `sha256=${mark}` } });
  console.log(message.type, res.status, await res.text());
  if (!res.ok) process.exitCode = 1;
};
await send({ type: 'hello' });
await send({
  type: 'tests', issue,
  list: {
    version: 1, url: 'https://example.com/', total: 3, counts: { passed: 1, failed: 1, blocked: 0, skipped: 0, untested: 1 },
    tests: [
      { ref: 'WEB-TC-1', title: 'Pay with a valid card', status: 'passed', run: 'WEB-RUN-1' },
      { ref: 'WEB-TC-2', title: 'Two offers on one order', status: 'failed', run: 'WEB-RUN-1' },
      { ref: 'WEB-TC-3', title: 'A guest pays without an account', status: 'untested', run: null },
    ],
  },
});

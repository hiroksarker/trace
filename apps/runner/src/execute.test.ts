import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { chromium, type Browser } from 'playwright-core';
import { runCase, type PlannedStep } from './execute.js';

const PAGE = `<!doctype html><title>Shop - Sign in</title>
<form onsubmit="event.preventDefault(); location.href='/menu?u=' + encodeURIComponent(document.querySelector('#email').value)">
  <label for="email">Email</label><input id="email">
  <input placeholder="Password" type="password">
  <label><input type="checkbox" id="keep"> Remember me</label>
  <label for="size">Size</label><select id="size"><option value="s">Small</option><option value="l">Large</option></select>
  <button>Sign in</button>
</form>`;
const MENU = `<!doctype html><title>Menu</title><h1>Welcome back</h1><a href="/cart">Cart</a><p hidden>Error</p>`;

let browser: Browser;
let base = '';
const server = createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  if (req.url === '/') return res.end(PAGE);
  if (req.url?.startsWith('/menu')) return res.end(MENU);
  res.statusCode = 404;
  res.end('missing');
});

before(async () => {
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as { port: number }).port}`;
  const executablePath = process.env.CHROMIUM_PATH ?? ['/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => require_exists(p));
  browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
});
after(async () => {
  await browser?.close();
  server.close();
});


function require_exists(p: string) {
  return existsSync(p);
}

const step = (index: number, actions: PlannedStep['actions']): PlannedStep => ({ index, action: `step ${index}`, expected: '', actions });

test('follows steps by labels, placeholders and button text', async () => {
  const page = await browser.newPage();
  const shots: number[] = [];
  const out = await runCase(page, base, [
    step(1, [{ do: 'goto', url: '/' }, { do: 'title', contains: 'Sign in' }]),
    step(2, [{ do: 'fill', target: 'Email', value: 'ann@example.com' }, { do: 'fill', target: 'Password', value: 'x' }]),
    step(3, [{ do: 'check', target: 'Remember me' }, { do: 'select', target: 'Size', value: 'Large' }]),
    step(4, [{ do: 'click', target: 'Sign in' }, { do: 'url', contains: '/menu' }, { do: 'see', text: 'Welcome back' }, { do: 'notSee', text: 'Error' }]),
  ], async (i) => {
    shots.push(i);
  });
  assert.equal(out.status, 'passed', out.message);
  assert.deepEqual(out.steps.map((s) => s.status), ['passed', 'passed', 'passed', 'passed']);
  assert.deepEqual(shots, [1, 2, 3, 4]);
  await page.close();
});

test('the first failing step fails the case, says why, and skips the rest', async () => {
  const page = await browser.newPage();
  const out = await runCase(page, base, [
    step(1, [{ do: 'goto', url: '/menu' }]),
    step(2, [{ do: 'click', target: 'Checkout' }]),
    step(3, [{ do: 'see', text: 'Paid' }]),
  ], async () => {});
  assert.equal(out.status, 'failed');
  assert.match(out.message!, /^Step 2 \(step 2\): no button, link or text called "Checkout" on the page$/);
  assert.deepEqual(out.steps.map((s) => s.status), ['passed', 'failed', 'skipped']);
  const missing = await runCase(page, base, [step(1, [{ do: 'goto', url: '/nope' }])], async () => {});
  assert.match(missing.message!, /\/nope answered 404/);
  const seen = await runCase(page, base, [step(1, [{ do: 'goto', url: '/menu' }, { do: 'notSee', text: 'Welcome back' }])], async () => {});
  assert.match(seen.message!, /expected not to see "Welcome back"/);
  await page.close();
});

import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { chromium, type Browser } from 'playwright-core';
import { runCase, type PlannedStep } from './execute.js';
import { explore, follow, shape } from './explore.js';
import { putJson } from './api.js';
import { areasOf } from './visual.js';
import { pageName, Sender, type Move } from './moves.js';
import { Recording } from './video.js';

const PAGE = `<!doctype html><title>Shop - Sign in</title>
<form onsubmit="event.preventDefault(); location.href='/menu?u=' + encodeURIComponent(document.querySelector('#email').value)">
  <label for="email">Email</label><input id="email">
  <input placeholder="Password" type="password">
  <label><input type="checkbox" id="keep"> Remember me</label>
  <label for="size">Size</label><select id="size"><option value="s">Small</option><option value="l">Large</option></select>
  <button>Sign in</button>
</form>`;
const MENU = `<!doctype html><title>Menu</title><h1>Welcome back</h1><a href="/cart">Cart</a><p hidden>Error</p>`;

const SHOP = `<!doctype html><title>Shop</title><h1>Shop</h1><a href="/">Sign in</a> <a href="/orders/1">Order 1</a> <a href="/orders/2">Order 2</a>
<a href="/gone">Old page</a> <a href="/logout">Log out</a> <a href="/orders/1/delete">Delete</a> <a href="/list.pdf">List</a> <a href="https://example.com/">Elsewhere</a>
<script>fetch('/api/none')</script>`;

const BROKEN = `<!doctype html><title>Broken</title><body style="margin:0;background:#fff7ed"><input id="key" aria-label="Key"><button onclick="document.body.style.background='red'; fetch('/api/pay?card=4111', { method: 'POST' }); console.error('Payment failed for s3cret'); nothing()">Pay</button>`;

let color = 'green';
const CART = () => `<!doctype html><title>Cart</title><h1>Cart</h1><p>Now: ${Math.random()}</p><button style="background:${color}">Pay</button>`;

let browser: Browser;
let base = '';
const visited: string[] = [];
const server = createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  if (req.url === '/') return res.end(PAGE);
  if (req.url?.startsWith('/menu')) return res.end(MENU);
  if (req.url === '/cart') return res.end(CART());
  if (req.url === '/broken') return res.end(BROKEN);
  if (req.url === '/shop') return res.end(SHOP);
  if (/^\/orders\/\d$/.test(req.url ?? '')) return res.end('<!doctype html><title>Order</title><h1>Order</h1>');
  visited.push(`${req.method} ${req.url}`);
  if (req.url?.startsWith('/api/orders')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.headers.authorization !== 'Bearer s3cret') return (res.statusCode = 401), res.end('{"error":"wrong key s3cret"}');
      res.statusCode = req.method === 'POST' ? 201 : 200;
      res.end(JSON.stringify({ data: { id: 42, items: [{ name: 'Pizza' }] }, got: body ? JSON.parse(body) : null }));
    });
    return;
  }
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

test('API steps send, check, save and clean up, without a picture', async () => {
  const page = await browser.newPage();
  const shots: number[] = [];
  const steps = (is: string): PlannedStep[] => [
    step(1, [{ do: 'header', name: 'Authorization', value: 'Bearer {{key}}' }]),
    step(2, [
      { do: 'request', method: 'POST', url: '/api/orders', body: '{"note": "{{note}}", "qty": {{qty}}}' },
      { do: 'status', is: 201 }, { do: 'json', path: 'data.items[0].name', is }, { do: 'json', path: 'got.note', is: 'a "b"' }, { do: 'json', path: 'got.qty', is: '2' }, { do: 'save', path: 'data.id', as: 'id' },
    ]),
    step(3, [{ do: 'request', method: 'GET', url: '/api/orders/{{id}}' }, { do: 'faster', ms: 5000 }]),
    { ...step(4, [{ do: 'request', method: 'DELETE', url: '/api/orders/{{id}}' }]), always: true },
  ];
  const options = { variables: { key: 's3cret', note: 'a "b"', qty: '2' }, secrets: ['key'] };
  const out = await runCase(page, base, steps('Pizza'), async (i) => void shots.push(i), options);
  assert.equal(out.status, 'passed', out.message);
  assert.match(out.steps[1].info!, /^POST \/api\/orders answered 201 in \d+ ms$/);
  assert.deepEqual(shots, []);
  assert.ok(visited.includes('DELETE /api/orders/42'));

  // Failing before anything was saved: there is nothing to clean up, and no request is made with a blank id.
  visited.length = 0;
  const failed = await runCase(page, base, steps('Pasta'), async () => {}, options);
  assert.match(failed.message!, /expected "data.items\[0\].name" to be "Pasta", but it is "Pizza"/);
  assert.deepEqual(failed.steps.map((s) => s.status), ['passed', 'failed', 'skipped', 'skipped']);
  assert.deepEqual(visited, ['POST /api/orders']);
  await page.close();
});

test('cleanup still runs after a failure, and a secret never shows in a message', async () => {
  const page = await browser.newPage();
  visited.length = 0;
  const out = await runCase(page, base, [
    step(1, [{ do: 'request', method: 'GET', url: '/api/orders' }, { do: 'status', is: 200 }]),
    { ...step(2, [{ do: 'request', method: 'DELETE', url: '/api/orders/1' }, { do: 'status', is: 200 }]), always: true },
  ], async () => {}, { variables: { key: 's3cret' }, secrets: ['key'] });
  assert.match(out.message!, /^Step 1 .*expected status 200, but GET \/api\/orders answered 401: \{"error":"wrong key •••"\}$/);
  assert.deepEqual(visited, ['GET /api/orders', 'DELETE /api/orders/1']);
  await page.close();
});

test('a renamed button is found only when healing is on, and it is reported', async () => {
  const page = await browser.newPage();
  const steps = [step(1, [{ do: 'goto', url: '/' }]), step(2, [{ do: 'fill', target: 'E-mail address', value: 'a' }, { do: 'click', target: 'Log in' }, { do: 'see', text: 'Welcome back' }])];
  const plain = await runCase(page, base, steps, async () => {});
  assert.equal(plain.status, 'failed');
  const healed = await runCase(page, base, steps, async () => {}, { heal: true });
  assert.equal(healed.status, 'passed', healed.message);
  assert.deepEqual(healed.steps[1].healed, [{ from: 'E-mail address', to: 'Email' }, { from: 'Log in', to: 'Sign in' }]);
  const check = await runCase(page, base, [step(1, [{ do: 'goto', url: '/' }, { do: 'see', text: 'Log in' }])], async () => {}, { heal: true });
  assert.equal(check.status, 'failed', 'what a test expects is never healed');
  await page.close();
});

test('a step this runner does not know fails instead of passing', async () => {
  const page = await browser.newPage();
  const out = await runCase(page, base, [step(1, [{ do: 'dance' } as never])], async () => {});
  assert.match(out.message!, /can't do "dance"; update it/);
  await page.close();
});

test('exploring follows links, notes forms and problems, and changes nothing', async () => {
  const page = await browser.newPage();
  visited.length = 0;
  const { pages, problems } = await explore(page, base, '/shop', 10);
  assert.deepEqual(pages.map((p) => p.path), ['/shop', '/', '/orders/1']);
  assert.deepEqual(pages[1].forms, [{
    submit: 'Sign in',
    fields: [
      { name: 'Email', type: 'text', required: false }, { name: 'Password', type: 'password', required: false },
      { name: 'Remember me', type: 'checkbox', required: false }, { name: 'Size', type: 'select', required: false, options: ['Small', 'Large'] },
    ],
  }]);
  assert.deepEqual(problems.map((p) => [p.kind, p.path, p.message, p.from]), [
    ['request', '/shop', 'GET /api/none answered 404', undefined], ['broken', '/gone', 'answered 404', '/shop'],
  ]);
  assert.deepEqual(visited.filter((v) => /logout|delete|pdf/.test(v)), []);
  await page.close();
});

test('which links are followed', () => {
  const at = new URL('http://shop.test/a/');
  assert.equal(follow('b?x=1#top', 'B', at)?.toString(), 'http://shop.test/a/b?x=1');
  for (const [href, text] of [['/sign-out', 'Bye'], ['/x', 'Delete order'], ['mailto:a@b.c', 'Mail'], ['javascript:void 0', 'x'], ['http://other.test/', 'Other'], ['/a.zip', 'Zip']]) {
    assert.equal(follow(href, text, at), null, href);
  }
  assert.equal(shape(new URL('http://x/orders/12/?b=1&a=2')), shape(new URL('http://x/orders/9?a=5&b=6')));
});

test('variables in a JSON body are escaped, and can not add to it', () => {
  const missing = (n: string): never => {
    throw new Error(n);
  };
  const vars = { a: '", "admin": true, "x": "', n: '3', b: '{{n}}' };
  assert.deepEqual(JSON.parse(putJson('{"v": "{{a}}", "n": {{n}}, "t": {{a}}, "b": "{{b}}"}', vars, missing)), { v: vars.a, n: 3, t: vars.a, b: '{{n}}' });
  assert.throws(() => putJson('{"v": {{none}}}', vars, missing), /none/);
});

test('a page is compared with its approved picture, and a change does not stop the test', async () => {
  let approved: Buffer | null = null;
  let kept: { png: Buffer; changed: number; areas: { x: number; y: number }[] } | null = null;
  const pictures = {
    approved: async () => approved,
    same: async () => ({ id: 'p1' }),
    keep: async (_step: number, _name: string, png: Buffer, changed: number, areas: { x: number; y: number }[]) => ((kept = { png, changed, areas }), { id: 'p1' }),
  };
  const steps: PlannedStep[] = [
    { index: 1, action: 'Go to /cart', expected: '', actions: [{ do: 'goto', url: '/cart' }] },
    { index: 2, action: '', expected: 'Page looks like "Cart", ignoring "Now:"', actions: [{ do: 'looks', name: 'Cart', ignore: ['Now:'] }] },
    { index: 3, action: '', expected: 'See "Pay"', actions: [{ do: 'see', text: 'Pay' }] },
  ];
  const run = async () => {
    const page = await browser.newPage();
    const out = await runCase(page, base, steps, async () => {}, { pictures });
    await page.close();
    return out;
  };
  const first = await run();
  assert.equal(first.status, 'passed');
  assert.equal(first.steps[1].looks![0].state, 'new');
  approved = kept!.png;
  const second = await run();
  assert.deepEqual(second.steps[1].looks, [{ picture: 'p1', name: 'Cart', state: 'same', changed: 0 }], 'the number that changes every time is ignored');
  color = 'red';
  const third = await run();
  color = 'green';
  assert.equal(third.status, 'failed');
  assert.match(third.message!, /doesn't look like "Cart" any more/);
  assert.deepEqual(third.steps.map((s) => s.status), ['passed', 'failed', 'passed']);
  assert.equal(kept!.areas.length, 1);
});

test('changed pixels near each other are one area', () => {
  const mask = Buffer.alloc(200 * 100 * 4);
  for (const [x, y] of [[5, 5], [30, 6], [150, 90]]) mask[(y * 200 + x) * 4 + 3] = 255;
  assert.deepEqual(areasOf(mask, 200, 100), [{ x: 0, y: 0, width: 32, height: 16 }, { x: 144, y: 80, width: 16, height: 16 }]);
});

test('a failure says what went wrong behind the page, without secrets or what is after the ?', async () => {
  const page = await browser.newPage();
  const out = await runCase(page, base, [
    step(1, [{ do: 'goto', url: '/broken' }]),
    step(2, [{ do: 'click', target: 'Pay' }, { do: 'see', text: 'Paid' }]),
  ], async () => {}, { variables: { key: 's3cret' }, secrets: ['key'] });
  await page.close();
  assert.equal(out.status, 'failed');
  assert.equal(out.steps[0].problems, undefined);
  assert.deepEqual([...(out.steps[1].problems ?? [])].sort((a, b) => a.kind.localeCompare(b.kind)), [
    { kind: 'console', text: 'Payment failed for •••' },
    { kind: 'request', text: 'POST /api/pay answered 404', status: 404 },
    { kind: 'script', text: 'nothing is not defined' },
  ]);
});

test('a video plays, jumps to a moment, and hides a secret that is typed', async () => {
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
  const film = await Recording.start(page, 640, 400);
  const out = await runCase(page, base, [
    step(1, [{ do: 'goto', url: '/broken' }, { do: 'fill', target: 'Key', value: '{{key}}' }, { do: 'wait', ms: 1200 }]),
    step(2, [{ do: 'click', target: 'Pay' }, { do: 'wait', ms: 1200 }]),
  ], async () => {}, { variables: { key: 's3cret' }, secrets: ['key'], since: film.started });
  assert.equal(await page.locator('#key').evaluate((e: any) => (globalThis as any).getComputedStyle(e).webkitTextSecurity), 'disc');
  const video = await film.finish(browser, 640, 400);
  await page.close();
  assert.ok(video && video.length < 200_000, `${video?.length} bytes`);
  const viewer = await browser.newPage();
  await viewer.goto(base);
  const seen = await viewer.evaluate(async ({ data, times }) => {
    const d = (globalThis as any).document;
    const v = d.createElement('video');
    const ready = new Promise((ok, no) => ((v.onloadeddata = ok), (v.onerror = () => no(new Error(v.error.message)))));
    v.src = `data:video/webm;base64,${data}`;
    await ready;
    const c = Object.assign(d.createElement('canvas'), { width: 640, height: 400 }).getContext('2d');
    const colours = [];
    for (const t of times) {
      await new Promise((ok) => ((v.onseeked = ok), (v.currentTime = t)));
      c.drawImage(v, 0, 0);
      const [r, g] = c.getImageData(320, 300, 1, 1).data;
      colours.push(r > 200 && g < 80 ? 'red' : r > 250 && g > 240 && g < 252 ? 'cream' : `${r} ${g}`);
    }
    return { colours, seconds: v.duration, width: v.videoWidth };
  }, { data: video.toString('base64'), times: [out.steps[1].at! / 1000 + 0.8, out.steps[1].at! / 1000 - 0.4] });
  await viewer.close();
  assert.deepEqual(seen.colours, ['red', 'cream']);
  assert.equal(seen.width, 640);
  assert.ok(seen.seconds > 2.4 && seen.seconds < 8, `${seen.seconds} s`);
});

test('says where it is while it runs, with a picture of each page', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const moves: Move[] = [];
  const pictures: string[] = [];
  const pages = new Set<string>();
  const watcher = new Sender(async (m) => moves.push(...m), async (name, jpeg) => pictures.push(`${name} ${jpeg.subarray(0, 2).toString('hex')}`), pages);
  const out = await runCase(page, base, [
    step(1, [{ do: 'goto', url: '/' }, { do: 'fill', target: 'Email', value: '{{key}}' }]),
    step(2, [{ do: 'click', target: 'Sign in' }, { do: 'see', text: 'Welcome back' }]),
    step(3, [{ do: 'click', target: 'Cart' }]),
    step(4, [{ do: 'goto', url: '/orders/1' }, { do: 'notSee', text: 'missing' }, { do: 'goto', url: '/s3cret' }]),
  ], async () => {}, { variables: { key: 's3cret' }, secrets: ['key'], watcher });
  await watcher.done();
  assert.equal(out.status, 'failed');
  assert.deepEqual(moves.map((m) => `${m.step} ${m.kind} ${m.page} ${m.target ?? ''}`.trim()), [
    '1 open /', '1 fill / Email', '2 click / Sign in', '2 see /menu Welcome back', '3 click /menu Cart', '3 arrive /cart',
    '4 open /orders/:id', '4 open /•••', '4 stop /••• /••• answered 404',
  ]);
  assert.deepEqual(moves.map((m) => m.seq), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(pictures, ['/ ffd8', '/menu ffd8', '/cart ffd8', '/orders/:id ffd8', '/••• ffd8']);
  const box = moves[2].box!;
  assert.ok(box[0] > 0 && box[0] < 1 && box[1] > 0 && box[1] < 0.5 && box[2] > 0 && box[3] > 0, String(box));
  await page.close();
});

test('a map that cannot be sent never changes the result', async () => {
  const page = await browser.newPage();
  let asked = 0;
  const watcher = new Sender(async () => { asked++; throw new Error('404'); }, async () => { asked++; throw new Error('404'); }, new Set());
  const out = await runCase(page, base, [step(1, [{ do: 'goto', url: '/' }]), step(2, [{ do: 'click', target: 'Sign in' }, { do: 'see', text: 'Welcome back' }])], async () => {}, { watcher });
  await watcher.done();
  assert.deepEqual([out.status, asked], ['passed', 1]);
  await page.close();
});

test('pages are named without ids and queries', () => {
  assert.equal(pageName('http://a.test/orders/12/?token=x', 'http://a.test/'), '/orders/:id');
  assert.equal(pageName('https://pay.test/card/0123456789abcdef0123', 'http://a.test'), 'pay.test/card/:id');
  assert.equal(pageName('about:blank', 'http://a.test'), null);
});

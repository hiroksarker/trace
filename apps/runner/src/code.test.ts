import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { type CodeTest, inWords, listTests, runTests, within } from './code.js';
import { reasonOf, sizeOf } from './local.js';
import type { Move } from './moves.js';
import { describe, gitFolders, givenFolders, siteOf } from './projects.js';
import { Follower, nameOf } from './trace.js';

const PAGE = (title: string, body: string) => `<!doctype html><title>${title}</title><h1>${title}</h1>${body}`;
const LOGIN = PAGE('Sign in', `<label for="p">Password</label><input id="p" type="password"><button onclick="location.href='/menu'">Go</button>`);

// Next to the runner's own packages, so that the made-up projects find Playwright and Vitest.
const home = realpathSync(mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), 'code-')));
const app = createServer((req, res) => void res.setHeader('content-type', 'text/html').end(req.url === '/login' ? LOGIN : PAGE('Menu', '<p>Margherita</p>')));

const put = (path: string, text: string) => {
  mkdirSync(dirname(join(home, path)), { recursive: true });
  writeFileSync(join(home, path), text);
};
const git = (dir: string) => execFileSync('git', ['init', '-q', '-b', 'main', join(home, dir)]);

before(async () => {
  await new Promise<void>((r) => app.listen(0, r));
  const at = `http://localhost:${(app.address() as { port: number }).port}`;
  git('shop-web');
  put('shop-web/package.json', '{"name":"shop-web"}');
  put('shop-web/playwright.config.ts', `import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: 'e2e', retries: 1, use: { baseURL: '${at}', launchOptions: { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] } } });`);
  put('shop-web/e2e/menu.spec.ts', `import { expect, test } from '@playwright/test';
test.describe('Menu', () => {
  test('opens after signing in', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Password').fill('made-up-word');
    await page.getByRole('button', { name: 'Go' }).click();
    await expect(page.getByRole('heading', { name: 'Menu' })).toBeVisible();
  });
  test('has a soup', async ({ page }) => {
    if (process.env.TRACE_TOKEN) throw new Error('the project can read the token');
    await page.goto('/menu');
    await expect(page.getByText('Soup')).toBeVisible({ timeout: 300 });
  });
});
test.skip('takes cards', () => {});`);
  git('tools/kitchen');
  put('tools/kitchen/package.json', '{"name":"kitchen","type":"module","devDependencies":{"vitest":"*"}}');
  put('tools/kitchen/clock.test.ts', `import { expect, test, describe } from 'vitest';
describe('Clock (new)', () => { test('ticks', () => expect(1).toBe(1)); test('rings', () => expect(2).toBe(3)); });`);
  put('tools/kitchen/node_modules/other/.git/HEAD', '');
  put('notes/todo.txt', 'not a git project');
});
after(() => {
  app.close();
  rmSync(home, { recursive: true, force: true });
});

test('git projects are found in the given folders, with what tests them', async () => {
  assert.throws(() => givenFolders(['--projects', join(home, 'nowhere')], ''), /There is no folder/);
  const found = await Promise.all(gitFolders(givenFolders(['--projects', home], home)).map(describe));
  assert.deepEqual(found.map((p) => [p.name, p.branch, p.tools]), [
    ['shop-web', 'main', [{ tool: 'playwright', dir: '' }]],
    ['kitchen', 'main', [{ tool: 'vitest', dir: '' }]],
  ]);
});

test('where the app of a project answers is read from how it is started', () => {
  put('sites/told/package.json', '{"scripts":{"dev":"vite --port 4100"},"devDependencies":{"vite":"*"}}');
  put('sites/usual/apps/web/package.json', '{"scripts":{"dev":"next dev"},"dependencies":{"next":"*"}}');
  put('sites/none/package.json', '{"dependencies":{"vite":"*"}}');
  assert.deepEqual(['told', 'usual', 'none'].map((n) => siteOf(join(home, 'sites', n))), ['http://localhost:4100', 'http://localhost:3000', undefined]);
});

test('a project gives only its own files', () => {
  assert.equal(within('/code/shop', 'e2e/a.ts'), join('/code/shop', 'e2e/a.ts'));
  for (const bad of ['../other', '/etc/passwd', 'e2e/../../other']) assert.throws(() => within('/code/shop', bad), /not in the project/);
});

test("a project's own Playwright tests are listed, run and followed without a change to them", async () => {
  process.env.TRACE_TOKEN = 'made-up';
  const project = join(home, 'shop-web');
  const tool = { tool: 'playwright' as const, dir: '' };
  const { tests, problems } = await listTests(project, 'shop-web', [tool]);
  assert.deepEqual(problems, []);
  assert.deepEqual(tests.map((t) => [t.key, t.line, t.ciKey]), [
    ['shop-web/e2e/menu.spec.ts > Menu > opens after signing in', 3, 'menu.spec.ts > Menu › opens after signing in'],
    ['shop-web/e2e/menu.spec.ts > Menu > has a soup', 9, 'menu.spec.ts > Menu › has a soup'],
    ['shop-web/e2e/menu.spec.ts > takes cards', 15, 'menu.spec.ts > takes cards'],
  ]);
  const seen = new Map<string, { steps: string[]; moves: Move[]; shown: number; pictures: string[]; starts: number; result?: string; error?: string; frames?: number; follower?: Follower }>();
  await runTests(project, tool, tests, false, {
    start: (t, _, out) => {
      const s = { steps: [], moves: [], shown: 0, pictures: [], starts: (seen.get(t.key)?.starts ?? 0) + 1 } as NonNullable<ReturnType<typeof seen.get>>;
      s.follower = new Follower(out, t.id, () => s.shown++, { move: (m) => s.moves.push(m), wants: (p) => !s.pictures.includes(p), picture: (p) => s.pictures.push(p) }, () => 1);
      seen.set(t.key, s);
    },
    step: (t, _, title) => seen.get(t.key)!.steps.push(title),
    look: () => seen.forEach((s) => s.follower?.read()),
    end: (t, status, __, error, trace) => {
      const s = seen.get(t.key)!;
      s.follower!.finish(trace);
      Object.assign(s, { result: status, error, frames: s.follower!.frames.length, follower: undefined });
    },
  });
  const [signIn, soup, cards] = tests.map((t: CodeTest) => seen.get(t.key)!);
  assert.equal(signIn.result, 'passed', signIn.error);
  assert.deepEqual(signIn.steps, ['Go to /login', 'Type "•••" into "Password"', 'Click "Go"', 'See "Menu"']);
  assert.deepEqual(signIn.moves.map((m) => [m.kind, m.page, m.target]).slice(0, 3), [['open', '/login', undefined], ['fill', '/login', 'Password'], ['click', '/login', 'Go']]);
  assert.ok(signIn.moves.find((m) => m.kind === 'click')!.box!.every((n) => n > 0 && n < 1));
  assert.deepEqual(signIn.pictures.sort(), ['/login', '/menu']);
  assert.ok(signIn.shown > 0 && signIn.frames! > 0);
  // Its first try failed too, and only the last one counts.
  assert.deepEqual([soup.result, soup.starts, soup.steps], ['failed', 2, ['Go to /menu', 'See "Soup"']]);
  assert.match(soup.error!, /Soup/);
  // The line comes right after what was wrong, so a long error never cuts it off.
  assert.match(soup.error!.split('\n')[1], /^ {4}at e2e\/menu\.spec\.ts:\d+:\d+$/);
  assert.ok(!soup.error!.includes(home));
  assert.equal(cards.result, 'skipped');
});

test("a project's own Vitest tests are listed, and only the chosen ones run", async () => {
  const project = join(home, 'tools', 'kitchen');
  const tool = { tool: 'vitest' as const, dir: '' };
  const { tests } = await listTests(project, 'kitchen', [tool]);
  assert.deepEqual(tests.map((t) => t.titles), [['Clock (new)', 'ticks'], ['Clock (new)', 'rings']]);
  const ended: unknown[] = [];
  await runTests(project, tool, [tests[1]], false, { start: () => {}, end: (t, status, _, error) => ended.push([t.titles[1], status, error?.split('\n')[0]]) });
  assert.equal(ended.length, 1);
  assert.deepEqual((ended[0] as string[]).slice(0, 2), ['rings', 'failed']);
});

test('what is missing is said, and the other tools are still read', async () => {
  const { tests, problems } = await listTests(join(home, 'tools', 'kitchen'), 'kitchen', [{ tool: 'jest', dir: '' }, { tool: 'cypress', dir: '' }, { tool: 'vitest', dir: '' }]);
  assert.equal(tests.length, 2);
  assert.match(problems[0], /Jest isn't installed.*npm install/);
  assert.match(problems[1], /can't run Cypress tests yet/);
});

test('steps and errors of Playwright read as sentences', () => {
  assert.equal(inWords('Click', "getByRole('listitem').getByRole('button', { name: 'Add' })"), 'Click "Add"');
  assert.equal(inWords('Expect "toHaveText"', "locator('#total')"), "Check locator('#total'): to have text");
  assert.equal(inWords('Pay the bill'), 'Pay the bill');
  assert.ok(!inWords("locator.getByLabel('Password').fill(made-up-word)").includes('made-up-word'));
  assert.equal(nameOf('internal:role=listitem >> internal:role=button[name="Add"i] >> nth=0'), 'Add');
  assert.equal(reasonOf("Error: expect(locator).toBeVisible() failed\n\nLocator: getByText('Soup')\nError: element(s) not found"), 'element(s) not found');
  assert.equal(reasonOf('Error: No kitchen'), 'No kitchen');
});

test('the size of a picture is read from its head', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 1, 0xc2, 3, 0x21, 3, 0, 0]);
  assert.deepEqual(sizeOf(jpeg), [800, 450]);
  assert.equal(sizeOf(Buffer.from([0xff, 0xd8])), null);
});

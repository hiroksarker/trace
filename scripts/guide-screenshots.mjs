// Takes every picture in docs/guide from a demo workspace filled by the seed scripts, so the pictures
// can be made again when the app changes and never show anyone's real work. See docs/CONTRIBUTING.md.
//   URL=http://localhost:5173 EMAIL=... PASSWORD=... TEAM_PASSWORD=... node scripts/guide-screenshots.mjs [name...]
// With names, only those pictures are taken. Needs Playwright with Chromium.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const URL_ = process.env.URL ?? 'http://localhost:5173';
const { EMAIL, PASSWORD, TEAM_PASSWORD } = process.env;
const out = process.env.OUT ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'images', 'guide');
/** THEME=dark takes them in dark mode, to check a page in both. */
const theme = process.env.THEME ?? 'light';
const only = new Set(process.argv.slice(2));
await mkdir(out, { recursive: true });

const signIn = async (email, password) => {
  const post = await fetch(`${URL_}/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  if (!post.ok) throw new Error(`sign-in as ${email}: ${post.status}`);
  const { token } = await post.json();
  const me = await (await fetch(`${URL_}/v1/me`, { headers: { authorization: `Bearer ${token}` } })).json();
  return { token, workspace: me.workspaces[0].id };
};
const owner = await signIn(EMAIL, PASSWORD);
const api = async (path, method = 'GET', body) => (await fetch(`${URL_}/v1${path}`, { method, headers: { authorization: `Bearer ${owner.token}`, 'x-trace-workspace': owner.workspace, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
const project = await api('/projects/SHOP');
const release = project.releases.find((r) => r.name === '2.0').id;
const dashboards = await api('/dashboards');

const browser = await chromium.launch();
const encoder = await (await browser.newContext()).newPage();
/** Chromium's own encoder, so no image library is needed. */
const webp = async (png) =>
  Buffer.from(
    await encoder.evaluate(async (data) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
      canvas.getContext('2d').drawImage(image, 0, 0);
      return canvas.toDataURL('image/webp', 0.86).split(',')[1];
    }, png.toString('base64')),
    'base64',
  );

const side = (label) => async (p) => p.locator('.sidebar').getByRole('button', { name: label, exact: true }).first().click();
const top = (label) => async (p) => p.locator('.topbar').getByRole('button', { name: label }).first().click();
const area = (label) => async (p) => p.locator('.app-switch').getByRole('tab', { name: label }).click();
const button = (name, n = 0) => async (p) => p.locator('main, .panel, [role=dialog], .modal').getByRole('button', { name }).nth(n).click();
const text = (t, n = 0) => async (p) => p.locator('main').getByText(t).nth(n).click();
const wait = (ms) => async (p) => p.waitForTimeout(ms);
/** A browser run opens on its map. */
const view = (name) => async (p) => {
  await p.getByRole('radio', { name, exact: true }).click();
};
/** Starts a suite and a runner (apps/runner, built), and waits until this test is at work. Needs scripts/demo-shop.mjs. */
const running = (suite, title, look = 'Map') => async (p) => {
  const id = (await api('/projects/SHOP/suites')).find((s) => s.name === suite).id;
  const { run } = await (await fetch(`${URL_}/v1/projects/SHOP/suites/${id}/run`, { method: 'POST', headers: { authorization: `Bearer ${owner.token}`, 'x-trace-workspace': owner.workspace, 'content-type': 'application/json' }, body: '{}' })).json();
  await side('Test runs & results')(p);
  await p.locator('.run-list').getByText(run, { exact: true }).click();
  await view(look)(p);
  if (look === 'Map') await p.getByRole('button', { name: 'Full screen' }).click();
  else await p.locator('.test-wall').evaluate((e) => { e.style.scrollMarginTop = '120px'; e.scrollIntoView(); });
  const runner = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'runner', 'dist', 'main.js');
  spawn(process.execPath, [runner, '--once'], { stdio: 'ignore', env: { ...process.env, TRACE_URL: URL_, TRACE_TOKEN: owner.token, TRACE_WORKSPACE: owner.workspace, RUNNER_NAME: 'qa-laptop', RUNNER_SLOW: look === 'Map' ? '' : '700', RUNNER_PARALLEL: look === 'Map' ? '1' : '4' } });
  if (look === 'Map') await p.locator('.map-now').getByText(title).waitFor({ timeout: 60_000 });
  else await p.locator('.wall-tile.running:has(img)', { hasText: title }).waitFor({ timeout: 60_000 });
  await p.waitForTimeout(2500);
};
/** Starts a runner (apps/runner, built) that walks through the made-up shop from its front page. */
const exploring = async () => {
  const environmentId = (await api('/projects/SHOP/environments')).find((e) => e.name === 'Staging').id;
  await api('/projects/SHOP/explorations', 'POST', { environmentId, startPath: '/welcome', maxPages: 25 });
  const runner = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'runner', 'dist', 'main.js');
  spawn(process.execPath, [runner, '--once'], { stdio: 'ignore', env: { ...process.env, TRACE_URL: URL_, TRACE_TOKEN: owner.token, TRACE_WORKSPACE: owner.workspace, RUNNER_NAME: 'qa-laptop', RUNNER_SLOW: '400' } });
};
/** An exploration that stopped at a site that asks the browser for a login, as a runner reports it. */
const lockedOut = async () => {
  const runner = { runner: 'qa-laptop' };
  const { id } = await api('/projects/SHOP/explorations', 'POST', { baseUrl: 'https://uat.example.com', maxPages: 25 });
  await api('/runner/explorations/claim', 'POST', runner);
  await api(`/runner/explorations/${id}/result`, 'POST', { pages: [], problems: [], error: 'uat.example.com asks the browser for a user and a password before it opens. Add them to the environment, under "Login the browser asks for", or check the ones that are there.' });
};
const see = (t) => async (p) => p.getByText(t).first().waitFor();
/** Adds a story to the story map. */
const pickStory = (title) => async (p) => {
  await p.locator('.mind-find input').fill(title);
  await p.locator('.mind-find [role=option]').getByText(title).first().click();
  await p.locator('.mind-chosen').getByText(title).waitFor();
  await p.waitForTimeout(500);
};
/** Scrolls to a heading or text, near the top of the picture. */
const to = (t) => async (p) => p.getByText(t).first().evaluate((e) => {
  e.style.scrollMarginTop = '130px';
  e.scrollIntoView({ block: 'start' });
});
/** Opens the project from For you, which lands on its board. */
const open = (name) => async (p) => p.locator('.side-project').filter({ hasText: name }).first().click();
const work = open('Web shop');
const tests = area('Test Management');
const docs = area('Wiki');
const settings = (tab, name = 'Web shop') => async (p) => {
  await open(name)(p);
  await side('Project settings')(p);
  await p.locator('.settings-nav').getByRole('button', { name: tab, exact: true }).click();
};
const gear = (label) => async (p) => {
  await p.locator('.icon-menu:not(.off-menu) .menu-button').first().click();
  await p.locator('.menu-pop').getByRole('button', { name: label }).click();
};
const itemPage = (ref) => ({ query: `?item=${ref}` });

/** Cuts the connection once the ticket is on this device, and retitles it. Nothing is sent: the picture's browser is thrown away. */
const offline = async (p) => {
  await p.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith('trace.brought.')), null, { timeout: 60_000 });
  // The development server hands out the comment box only now.
  await p.keyboard.press('m');
  await p.locator('.ProseMirror').first().waitFor();
  await p.getByRole('button', { name: 'Cancel' }).last().click();
  await p.waitForTimeout(800);
  await p.context().setOffline(true);
  await p.getByTitle('Click to change the title').click();
  await p.getByRole('textbox', { name: 'Title' }).fill('Apply one discount code');
  await p.getByRole('textbox', { name: 'Title' }).press('Enter');
  await p.locator('.off-badge').waitFor();
};
const offlineMenu = async (p) => p.locator('.off-badge').click();

/** name: { query, as, steps, size, theme, language } */
const SHOTS = {
  'sign-in': { as: null },
  'for-you': {},
  'my-work': { steps: [side(/^My work/)] },
  offline: {
    ...itemPage('SHOP-4'),
    steps: [offline, async (p) => p.keyboard.press('m'), async (p) => p.keyboard.type('Agreed with Priya on the train: one code per order.'), async (p) => p.getByRole('button', { name: /^(Save|Comment)$/ }).last().click(), offlineMenu],
  },
  'offline-choice': {
    ...itemPage('SHOP-4'),
    // A teammate's change that only this picture sees.
    steps: [offline, async (p) => p.context().route('**/v1/items/SHOP-4', async (r) => {
      if (r.request().method() !== 'GET') return r.abort();
      const answer = await r.fetch();
      return r.fulfill({ response: answer, json: { ...(await answer.json()), title: 'Apply a discount code in the cart' } });
    }), async (p) => p.context().setOffline(false), async (p) => p.locator('.off-badge.ask').waitFor({ timeout: 30_000 }), offlineMenu],
  },
  notifications: { steps: [side(/^Notifications/)] },
  'notification-bell': { steps: [async (p) => p.locator('.topbar').getByRole('button', { name: /notification/i }).first().click()] },
  board: { steps: [work] },
  'dark-board': { theme: 'dark', steps: [work, async (p) => p.locator('.topbar .icon-menu.right .menu-button, .topbar .icon-menu .menu-button').last().click()] },
  'language-board': { language: 'de', steps: [work, async (p) => p.locator('.topbar .icon-menu:not(.off-menu) .menu-button').last().click()] },
  'language-ticket': { language: 'ja', ...itemPage('SHOP-2') },
  'board-rows': { steps: [work, async (p) => p.getByLabel('Rows', { exact: true }).selectOption({ label: 'Rows by assignee' })] },
  'board-qa': { steps: [work, async (p) => p.locator('.board-pick').selectOption({ label: 'QA board' })] },
  'board-settings': { steps: [work, async (p) => p.getByRole('button', { name: 'Board settings' }).click()] },
  backlog: { steps: [work, side('Backlog')] },
  'sprint-past': { steps: [work, side('Backlog'), async (p) => p.getByRole('button', { name: 'Show past sprints' }).click(), to('Past sprints')] },
  'sprint-report': { steps: [work, side('Sprint reports'), async (p) => p.getByRole('radio', { name: 'Web' }).click()], size: { width: 1440, height: 1500 } },
  'sprint-report-teams': { steps: [work, side('Sprint reports')], size: { width: 1440, height: 760 } },
  'sprint-report-next': { steps: [work, side('Sprint reports'), async (p) => p.getByLabel('Sprint', { exact: true }).selectOption({ label: 'Sprint 8' }), async (p) => p.getByRole('radio', { name: 'Mobile' }).click()], size: { width: 1440, height: 1240 } },
  'sprint-report-layout': { steps: [work, side('Sprint reports'), button('Teams and layout'), async (p) => p.getByRole('tab', { name: 'What the report shows' }).click()] },
  summary: { steps: [work, side('Summary')] },
  flow: { steps: [work, side('Flow report')] },
  roadmap: { steps: [work, side('Roadmap')] },
  releases: { steps: [work, side('Releases')] },
  'project-plan': { steps: [work, side('Project plan'), see('AI drafts to review'), to(/^All$/)] },
  'project-plan-drafts': { steps: [work, side('Project plan'), see('AI drafts to review')] },
  'project-plan-ai': { steps: [work, side('Project plan'), button('Draft with AI')] },
  'registers-risks': { steps: [work, side('Registers')] },
  'registers-risk': { steps: [work, side('Registers'), text('The card provider goes down')] },
  'registers-change': { steps: [work, side('Registers'), async (p) => p.getByRole('tab', { name: /^Change requests/ }).click(), text('Add gift cards to release 2.0'), async (p) => p.locator('.reg-decide').scrollIntoViewIfNeeded()] },
  budget: { steps: [work, side('Budget')] },
  'release-page': { query: `?release=${release}` },
  'release-readiness': { query: `?release=${release}`, steps: [async (p) => p.getByRole('tab', { name: 'Readiness' }).click()] },
  create: { steps: [work, top('Create')] },
  ticket: itemPage('SHOP-2'),
  'ticket-activity': { ...itemPage('SHOP-2'), steps: [to('Activity')] },
  'ticket-undo': { ...itemPage('SHOP-2'), steps: [async (p) => p.getByRole('tab', { name: /^History/ }).click(), to('Activity')] },
  'ticket-development': { ...itemPage('SHOP-2'), steps: [to('Development')] },
  'ticket-tests': { ...itemPage('SHOP-2'), steps: [to(/^Tests ?\d+ failing/)] },
  'ticket-drafts': { ...itemPage('SHOP-6'), steps: [to('AI test drafts')] },
  epic: itemPage('SHOP-1'),
  docs: { steps: [docs] },
  'docs-page': { steps: [docs, async (p) => p.getByText('Checkout v2 requirements').first().click()] },
  'docs-editor': { steps: [docs, async (p) => p.getByText('Checkout v2 requirements').first().click(), wait(800), button(/^Edit/)] },
  'test-overview': { steps: [tests] },
  'test-todo': { steps: [tests, side('Todo')] },
  milestones: { steps: [tests, side('Milestones')] },
  'test-runs': { steps: [tests, side('Test runs & results')] },
  'test-run': { steps: [tests, side('Test runs & results'), text('Release 2.0 regression'), to(/^Build 2.0.0-rc1/), text('3-D Secure challenge opens for a card that asks')] },
  'test-triage': { steps: [tests, side('Test runs & results'), text('Nightly #806'), button(/triage|Group/i), to('Failure triage')] },
  'browser-run': { steps: [tests, side('Test runs & results'), text('Pizza shop in Chrome'), view('List'), async (p) => p.locator('.bcase-head').nth(1).click(), to(/^Ran against/)] },
  autotests: { steps: [tests, side('Automated tests')], size: { width: 1536, height: 1120 } },
  suites: { steps: [tests, side('Test suites')] },
  // Needs a runner called ann-laptop that has the two projects of scripts/demo-code.sh, and SLOW=1500 to follow by eye.
  'code-projects': {
    steps: [tests, side('Tests in your code'), async (p) => { for (const n of ['shop-web', 'kitchen']) await p.getByRole('checkbox', { name: new RegExp(n) }).check(); }, async (p) => p.mouse.move(0, 0)], size: { width: 1536, height: 520 },
    before: async () => { for (const c of (await api('/projects/SHOP/code-projects')).projects) await api(`/projects/SHOP/code-projects/${c.id}`, 'DELETE'); },
  },
  'code-run': {
    steps: [tests, side('Tests in your code'), async (p) => p.getByRole('button', { name: /^Run all/ }).click(), async (p) => p.locator('.wall-tile.running:has(img)').nth(2).waitFor({ timeout: 90_000 }), wait(300)], size: { width: 1536, height: 1000 },
    before: async () => {
      const found = (await api('/projects/SHOP/code-projects')).runners.flatMap((r) => r.projects.map((c) => ({ runner: r.name, path: c.path })));
      await api('/projects/SHOP/code-projects', 'POST', { projects: found });
      while ((await api('/projects/SHOP/code-projects')).projects.some((c) => c.status !== 'ready')) await new Promise((r) => setTimeout(r, 1000));
    },
  },
  'code-tests': { steps: [tests, side('Tests in your code')], size: { width: 1536, height: 820 } },
  'tool-results': { steps: [tests, side('Results from your tools')], size: { width: 1536, height: 1180 } },
  'tool-results-selenium': { steps: [tests, side('Results from your tools'), async (p) => p.getByRole('radio', { name: 'Selenium' }).click()], size: { width: 1536, height: 1180 } },
  // Needs scripts/demo-code/ running on :4080 from the same folder, its plan made and run once with an environment, and one rule
  // taken out of Checkout.jsx before that run, so there is a failure to show.
  'code-plan': { steps: [tests, side('Test plan from code'), wait(1200)], size: { width: 1536, height: 1000 } },
  'code-plan-map': { steps: [tests, side('Test plan from code'), button('Map'), wait(900), async (p) => p.mouse.move(0, 0), wait(400)], size: { width: 1536, height: 1240 } },
  'code-plan-page': { steps: [tests, side('Test plan from code'), button('Map'), wait(600), async (p) => p.locator('.cp-page', { hasText: 'Checkout' }).click(), async (p) => p.mouse.move(0, 0), wait(700)], size: { width: 1536, height: 1000 } },
  'connect-runner': {
    // No real token in a picture.
    before: (p) => p.route('**/v1/tokens', (r) => r.fulfill({ json: { token: 'trc_this-is-made-up' } })),
    steps: [tests, side('Automated tests'), button(/Connect (a runner|another)/), button('Make the command')], size: { width: 1536, height: 820 },
  },
  'suite-sign-in': { steps: [tests, side('Test suites'), text('signs in once with'), async (p) => p.locator('section.tile', { hasText: 'signs in once with' }).getByRole('button', { name: 'Edit' }).click(), async (p) => p.getByText('Sign in once with this test').scrollIntoViewIfNeeded(), wait(500)], size: { width: 1536, height: 900 } },
  'kitchen-run': { steps: [tests, side('Automated tests'), button(/Kitchen on Staging/), view('List'), async (p) => p.getByText('Clear the orders on a phone').last().click(), button('Watch the video'), wait(2000)], size: { width: 1536, height: 940 } },
  'test-schedules': { steps: [tests, side('Schedules')], size: { width: 1536, height: 760 } },
  'explore-app': { steps: [tests, side('Explore an app'), async (p) => p.locator('.map-test', { hasText: '/book' }).click(), async (p) => p.locator('.site-views').evaluate((e) => window.scrollBy(0, e.getBoundingClientRect().top - 80)), async (p) => p.getByRole('button', { name: /with everything filled in$/ }).click(), wait(900)], size: { width: 1536, height: 1050 } },
  'explore-flows': { steps: [tests, side('Explore an app'), button(/^Test flows/), wait(1200), async (p) => p.locator('.site-views').evaluate((e) => window.scrollBy(0, e.getBoundingClientRect().top - 80)), wait(500)], size: { width: 1536, height: 860 } },
  'explore-live': { steps: [tests, exploring, side('Explore an app'), async (p) => p.getByText('Walking through your app').waitFor({ timeout: 60_000 }), async (p) => p.locator('.map-page img').nth(1).waitFor({ timeout: 60_000 })], size: { width: 1536, height: 800 } },
  heals: { steps: [tests, side('Healed steps')], size: { width: 1536, height: 620 } },
  'suite-edit': { steps: [tests, side('Test suites'), button('Edit', 2)], size: { width: 1536, height: 1150 } },
  'visual-changes': { steps: [tests, side('Visual changes'), see('Approved'), wait(1200)], size: { width: 1536, height: 1180 } },
  'visual-slider': { steps: [tests, side('Visual changes'), async (p) => p.getByRole('radio', { name: 'Slider' }).first().click(), async (p) => p.getByLabel('Approved on the left, now on the right').first().fill('30'), wait(1000)], size: { width: 1536, height: 900 } },
  'play-steps': { steps: [tests, side('Automated tests'), button(/Smoke on Staging/), view('List'), button('Watch the video'), wait(1500)], size: { width: 1536, height: 940 } },
  'failed-test': { steps: [tests, side('Automated tests'), button(/Regression on Staging/), view('Screens'), async (p) => p.locator('.browser-results').evaluate((e) => { e.style.scrollMarginTop = '110px'; e.scrollIntoView(); }), wait(1500)], size: { width: 1536, height: 760 } },
  'why-it-failed': { steps: [tests, side('Automated tests'), button(/Smoke on Staging/), view('List'), see(/Likely cause/), async (p) => p.locator('.step-problems').first().scrollIntoViewIfNeeded(), wait(1500)], size: { width: 1536, height: 1180 } },
  'test-map': { steps: [tests, side('Automated tests'), button(/Regression on Staging/), view('Map'), async (p) => p.locator('.test-map').scrollIntoViewIfNeeded(), wait(1500)], size: { width: 1536, height: 900 } },
  'test-map-live': { steps: [tests, running('Regression', 'A coupon lowers the total')], size: { width: 1440, height: 760 } },
  'test-screens-live': { steps: [tests, running('Everything', '', 'Screens'), async (p) => p.locator('.wall-tile.running:has(img)').nth(2).waitFor({ timeout: 60_000 }), wait(500)], size: { width: 1536, height: 1000 } },
  'test-watch': { steps: [tests, running('Everything', 'A coupon lowers the total', 'Screens'), async (p) => p.locator('.wall-tile.running', { hasText: 'A coupon lowers the total' }).click()], size: { width: 1536, height: 780 } },
  'test-screens': { steps: [tests, side('Automated tests'), button(/Everything on Staging/), view('Screens'), async (p) => p.getByRole('button', { name: 'Full screen' }).click(), async (p) => p.getByRole('button', { name: 'Play all videos' }).click(), wait(2500)], size: { width: 1536, height: 940 } },
  'explore-login': { steps: [tests, lockedOut, side('Explore an app'), async (p) => p.getByRole('button', { name: 'Add the login' }).waitFor()], size: { width: 1536, height: 560 } },
  'environment-login': { steps: [tests, side('Environments'), button('Add environment'), async (p) => { await p.getByLabel('Name', { exact: true }).first().fill('UAT'); await p.getByLabel('App address').fill('https://uat.example.com'); await p.getByLabel('User', { exact: true }).fill('ann'); await p.getByLabel('Password', { exact: true }).fill('made-up'); }], size: { width: 1536, height: 860 } },
  environments: { steps: [tests, side('Environments')], size: { width: 1536, height: 700 } },
  'api-run': { steps: [tests, side('Automated tests'), button(/Orders API on Staging/), to(/^Ran against/)], size: { width: 1536, height: 1100 } },
  'mind-feature': { steps: [tests, side('Feature map'), async (p) => p.getByLabel('Feature', { exact: true }).selectOption('Checkout'), wait(600)] },
  'mind-story': { steps: [tests, side('Story map'), async (p) => p.locator('.mind-find input').fill('Save cards'), wait(900), async (p) => p.locator('.mind-find input').press('Enter'), see('Open questions'), wait(600)] },
  'mind-generate': { steps: [tests, side('Story map'), pickStory('Save cards'), pickStory('Pay by card at'), button(/^Generate (with AI|a new version)/), see('3 criteria'), wait(900)], size: { width: 1536, height: 1000 } },
  'mind-edit': { steps: [tests, side('Story map'), pickStory('Save cards'), button(/^Edit$/), wait(600)], size: { width: 1536, height: 1000 } },
  'mind-run': { steps: [tests, side('Automation map'), async (p) => p.getByLabel('Run', { exact: true }).selectOption({ index: 0 }), wait(900)] },
  'test-cases': { steps: [tests, side('Test cases')] },
  'test-case': { steps: [tests, side('Test cases'), button(/expand all/i), text('Pay with a saved card that needs 3-D Secure')] },
  'shared-steps': { steps: [tests, side('Shared steps'), button('Sign in as a shopper')] },
  'case-data': { steps: [tests, side('Test cases'), button(/expand all/i), text('Pay with each card we accept'), to('Pay with each card we accept')] },
  'run-rows': { steps: [tests, side('Test runs & results'), text('Cards on staging'), text('Pay with each card we accept'), to(/^Build|^Manual · started/)], size: { width: 1536, height: 1100 } },
  generate: { steps: [tests, side('Generate from requirements'), text(/Pay by card at checkout/), to(/^FAIL$/)] },
  reports: { steps: [tests, side('Reports')] },
  'report-comparison': { steps: [tests, side('Reports'), async (p) => p.getByRole('tab', { name: /Comparison/ }).click()] },
  'ai-quality': { steps: [tests, side('AI quality')] },
  'ai-usage': { steps: [tests, side('AI quality'), async (p) => p.getByRole('tab', { name: "Trace's own AI" }).click(), see('By feature'), button('Test drafts from a story')], size: { width: 1536, height: 1200 } },
  'ai-reject': { ...itemPage('SHOP-6'), steps: [to('AI test drafts'), button(/^Reject$/), button('Too vague'), async (p) => p.getByPlaceholder('Anything to add?').fill('Say which error the shopper sees')] },
  'ai-limit': { steps: [top('Apps'), text(/^Claude$/), see('Monthly token limit')] },
  'plan-signoff': { steps: [tests, side('Test plans & sign-off')] },
  'case-review': { steps: [tests, side('Case review')] },
  charters: { steps: [tests, side('Exploratory sessions')] },
  search: { steps: [top('Filters'), async (p) => p.locator('.menu-pop').getByRole('button', { name: /Untested stories/ }).click(), async (p) => p.locator('main input').first().fill('project = SHOP AND type = story AND status != done AND coverage != full'), button('Search')] },
  'command-menu': { steps: [work, async (p) => p.keyboard.press('Control+k'), wait(300), async (p) => p.keyboard.type('checkout')] },
  dashboard: { steps: [top('Dashboards'), async (p) => p.locator('.menu-pop').getByRole('button', { name: /Checkout health/ }).click(), wait(2500)] },
  apps: { steps: [top('Apps')] },
  'app-install': { steps: [top('Apps'), text('Slack')] },
  automation: { steps: [top('Automation')] },
  'automation-rule': { steps: [top('Automation'), text('Critical bugs are urgent')] },
  people: { steps: [gear(/People/)] },
  'two-step': {
    steps: [work, async (p) => p.locator('.topbar .icon-menu:not(.off-menu) .menu-button').last().click(), async (p) => p.getByRole('button', { name: 'Two-step sign-in' }).click(),
      async (p) => p.getByLabel('Your password').fill(PASSWORD), async (p) => p.getByRole('button', { name: 'Set it up' }).click(), see('Scan this with your phone')],
  },
  security: { steps: [gear(/Security/)] },
  features: { steps: [gear(/^\s*Features/)] },
  'settings-people': { steps: [settings('People')], size: { width: 1440, height: 1060 } },
  'access-check': {
    steps: [settings('People'), async (p) => p.getByLabel('Check access of').selectOption({ label: 'Noor Ahmed' }), to('Why can someone get in, or not?'), wait(400)],
  },
  groups: { steps: [gear(/People/), to(/^Groups$/), wait(400)], size: { width: 1440, height: 1000 } },
  'settings-permissions': { steps: [settings('Permissions')] },
  'settings-workflow': { steps: [settings('Workflow')] },
  'settings-transitions': { steps: [settings('Workflow'), to(/^Transitions$/)] },
  'settings-issue-types': { steps: [settings('Issue types')] },
  'settings-fields': { steps: [settings('Fields & checklists')] },
  'settings-limits': { steps: [settings('Limits & sprints')] },
  'settings-components': { steps: [settings('Components')] },
  'settings-case-rules': { steps: [settings('Test case rules')] },
  'settings-result-statuses': { steps: [settings('Result statuses')] },
  'settings-repositories': { steps: [settings('Repositories')] },
  'settings-imports': { steps: [settings('Imports and sync', 'Moved from Jira')] },
  'viewer-board': { as: 'vic@example.com', steps: [work] },
};

const failed = [];
const take = async ([name, shot]) => {
  const who = shot.as === null ? null : shot.as ? await signIn(shot.as, TEAM_PASSWORD) : owner;
  const context = await browser.newContext({ viewport: shot.size ?? { width: 1536, height: 960 }, deviceScaleFactor: 2, colorScheme: 'light', reducedMotion: 'reduce' });
  if (who) {
    await context.addInitScript(([t, w, k, theme, language]) => {
      localStorage.setItem('trace.token', t);
      localStorage.setItem('trace.workspace', w);
      localStorage.setItem('trace.project', k);
      localStorage.setItem('trace.theme', theme);
      localStorage.setItem('trace.language', language);
    }, [who.token, who.workspace, 'SHOP', shot.theme ?? theme, shot.language ?? 'en']);
  }
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  try {
    await shot.before?.(page);
    await page.goto(`${URL_}/${shot.query ?? ''}`);
    await page.waitForTimeout(who ? 1800 : 900);
    for (const step of shot.steps ?? []) {
      await step(page);
      await page.waitForTimeout(700);
    }
    await page.waitForTimeout(900);
  } catch (e) {
    failed.push(`${name}: ${e.message.split('\n')[0]}`);
  }
  await writeFile(join(out, `${name}.webp`), await webp(await page.screenshot()));
  await context.close();
};
const queue = Object.entries(SHOTS).filter(([n]) => !only.size || only.has(n));
const total = queue.length;
await Promise.all([1, 2, 3].map(async () => {
  while (queue.length) await take(queue.shift());
}));
await browser.close();
console.log(`${total - failed.length} of ${total} pictures taken in ${out}`);
if (failed.length) {
  console.error(failed.join('\n'));
  process.exitCode = 1;
}

#!/usr/bin/env node
/**
 * Trace browser runner. Claims queued plain-English test cases from Trace, follows their
 * steps in Chromium, and records each result with a screenshot per step.
 *
 *   TRACE_URL=https://trace.example.com TRACE_TOKEN=... TRACE_WORKSPACE=... node dist/main.js [--once] [--headed]
 *
 * CHROMIUM_PATH points at the browser; without it the runner looks in the usual places.
 * --once exits when the queue is empty instead of waiting for more work.
 */
import { existsSync, statSync } from 'node:fs';
import { hostname } from 'node:os';
import { chromium, type Browser, type BrowserContextOptions } from 'playwright-core';
import { runCase, type Pictures, type PlannedStep } from './execute.js';
import { Sender } from './moves.js';
import { Recording } from './video.js';
import { SignedIn, type First } from './sign-in.js';
import { explore } from './explore.js';

const api = (process.env.TRACE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const token = process.env.TRACE_TOKEN ?? '';
const workspace = process.env.TRACE_WORKSPACE ?? '';
const name = process.env.RUNNER_NAME ?? hostname();
const once = process.argv.includes('--once');
const headed = process.argv.includes('--headed');
const video = process.env.RUNNER_VIDEO !== 'off';
const idle = Number(process.env.RUNNER_IDLE_MS ?? 3000);

if (!token || !workspace) {
  console.error('Set TRACE_TOKEN and TRACE_WORKSPACE (an API token of a member, and the workspace id).');
  process.exit(2);
}

const CANDIDATES = [
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
];

function browserPath(): string | undefined {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  return CANDIDATES.find((p) => existsSync(p) && statSync(p).isFile());
}

/** What this runner can do; Trace gives it only cases it can follow. 2: API steps, variables and healing. 3: comparing pictures. 4: files, pop-ups, screen sizes, rows, and signing in once. */
const VERSION = '4';

async function call<T>(method: string, path: string, body?: unknown, type = 'application/json', wait?: number): Promise<T> {
  const res = await fetch(`${api}/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'x-trace-workspace': workspace, 'content-type': type, 'x-trace-runner': VERSION },
    body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : new Uint8Array(body as Buffer),
    signal: wait ? AbortSignal.timeout(wait) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : null) as T;
}

/** The project's approved pictures, as one job sees them. */
const picturesOf = (job: string): Pictures => ({
  approved: async (picture) => {
    const res = await fetch(`${api}/v1/runner/jobs/${job}/pictures?name=${encodeURIComponent(picture)}`, {
      headers: { authorization: `Bearer ${token}`, 'x-trace-workspace': workspace, 'x-trace-runner': VERSION },
    });
    if (res.status === 204) return null;
    if (!res.ok) throw new Error(`Trace didn't give the approved picture: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  },
  same: (step, picture) => call('POST', `/runner/jobs/${job}/pictures/${step}/same`, { name: picture }),
  keep: (step, picture, png, changed, areas) => {
    const q = new URLSearchParams({ name: picture, runner: `${name} (${process.platform})`, changed: String(changed), areas: areas.map((a) => [a.x, a.y, a.width, a.height].join(',')).join(';') });
    return call('POST', `/runner/jobs/${job}/pictures/${step}?${q}`, png, 'image/png');
  },
});

interface Job {
  id: string;
  runRef: string;
  caseRef: string;
  title: string;
  baseUrl: string;
  steps: PlannedStep[];
  /** Values for {{variables}} in the steps, and which of them are secret. */
  variables?: Record<string, string>;
  secrets?: string[];
  heal?: boolean;
  /** Followed once in each run, such as signing in; this test starts from there. */
  first?: First;
}

/** An app to walk through, so Trace can draft tests from what is there. */
interface Exploration {
  id: string;
  baseUrl: string;
  startPath: string;
  maxPages: number;
  /** Followed first, such as signing in. */
  steps: PlannedStep[];
  variables: Record<string, string>;
  secrets: string[];
}

const SIZE = { width: 1280, height: 800 };
/** Steps that need no page have nothing to film. */
const API_STEPS = new Set(['request', 'header', 'status', 'json', 'body', 'notBody', 'faster', 'save']);

/** The pages this runner has sent a picture of, for the run it works on. One picture of each is enough. */
let pictured = { run: '', pages: new Set<string>() };

const signedIn = new SignedIn();

async function work(browser: Browser, job: Job) {
  let storageState: BrowserContextOptions['storageState'];
  if (job.first) {
    try {
      storageState = await signedIn.state(browser, job.runRef, job.baseUrl, job.first, { variables: job.variables, secrets: job.secrets, heal: job.heal }, SIZE);
    } catch (e) {
      const message = (e as Error).message.split('\n')[0];
      await call('POST', `/runner/jobs/${job.id}/result`, { status: 'blocked', message, steps: [], runner: name });
      console.error(`${job.runRef} ${job.caseRef} blocked: ${message}`);
      return;
    }
  }
  const context = await browser.newContext({ viewport: SIZE, storageState });
  const page = await context.newPage();
  // A test counts without its video, so nothing about one ever fails it.
  const without = (e: Error) => (console.error(`${job.caseRef}: no video: ${e.message.split('\n')[0]}`), null);
  const seen = job.steps.some((s) => s.actions.some((a) => !API_STEPS.has(a.do)));
  const film = video && seen ? await Recording.start(page, SIZE.width, SIZE.height).catch(without) : null;
  if (pictured.run !== job.runRef) pictured = { run: job.runRef, pages: new Set() };
  const watcher = new Sender(
    (moves) => call('POST', `/runner/jobs/${job.id}/moves`, { moves }, undefined, 10_000),
    (path, jpeg) => call('POST', `/runner/jobs/${job.id}/pages?path=${encodeURIComponent(path)}`, jpeg, 'image/jpeg', 10_000),
    pictured.pages,
  );
  try {
    const outcome = await runCase(page, job.baseUrl, job.steps, async (index, jpeg) => {
      await call('POST', `/runner/jobs/${job.id}/shots/${index}`, jpeg, 'image/jpeg');
    }, { variables: job.variables, secrets: job.secrets, heal: job.heal, pictures: picturesOf(job.id), since: film?.started, watcher });
    await watcher.done();
    const webm = await film?.finish(browser, SIZE.width, SIZE.height).catch(without);
    if (webm) await call('POST', `/runner/jobs/${job.id}/video`, webm, 'video/webm').catch(without);
    await call('POST', `/runner/jobs/${job.id}/result`, { ...outcome, runner: name });
    console.log(`${job.runRef} ${job.caseRef} ${outcome.status}${outcome.message ? `: ${outcome.message}` : ''}`);
  } catch (e) {
    // The browser itself broke: say so on the result rather than leave it running.
    const message = `The runner stopped: ${(e as Error).message.split('\n')[0]}`;
    await call('POST', `/runner/jobs/${job.id}/result`, { status: 'blocked', message, steps: [], runner: name }).catch(() => {});
    console.error(`${job.runRef} ${job.caseRef} blocked: ${message}`);
  } finally {
    await context.close();
  }
}

async function walk(browser: Browser, x: Exploration) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  let result: unknown;
  try {
    if (x.steps.length) {
      const first = await runCase(page, x.baseUrl, x.steps, async () => {}, { variables: x.variables, secrets: x.secrets });
      if (first.status !== 'passed') throw new Error(`The steps before exploring didn't work. ${first.message}`);
    }
    result = await explore(page, x.baseUrl, x.startPath, x.maxPages);
  } catch (e) {
    result = { error: (e as Error).message.split('\n')[0] };
  } finally {
    await context.close().catch(() => {});
  }
  await call('POST', `/runner/explorations/${x.id}/result`, result);
  console.log(`explored ${x.baseUrl}`);
}

/** The next app to explore. An older Trace, or one with the feature turned off, has none. */
const nextExploration = () =>
  call<{ exploration: Exploration | null }>('POST', '/runner/explorations/claim', { runner: name }).then((r) => r.exploration, (e: Error) => {
    if (/: 40[34] /.test(e.message)) return null;
    throw e;
  });

const executablePath = browserPath();
// In a container Chromium can't make its own sandbox; on a person's own Mac it can, and should.
const args = process.platform === 'darwin' ? [] : ['--no-sandbox'];
const browser = await chromium.launch({ executablePath, headless: !headed, args }).catch(async (e: Error) => {
  if (!once) throw e;
  // Nobody watches a runner that is started for each run, so the results say why nothing ran.
  const message = executablePath ? `The browser did not start: ${e.message.split('\n')[0]}` : 'No browser to run this in. Install Google Chrome on the computer that runs Trace, then run it again.';
  for (;;) {
    const { job } = await call<{ job: Job | null }>('POST', '/runner/claim', { runner: name });
    if (!job) {
      const x = await nextExploration();
      if (!x) process.exit(0);
      await call('POST', `/runner/explorations/${x.id}/result`, { error: message });
      continue;
    }
    await call('POST', `/runner/jobs/${job.id}/result`, { status: 'blocked', message, steps: [], runner: name });
  }
});
console.log(`runner ${name} ready (${executablePath ?? 'bundled browser'}), asking ${api} for work`);
let stop = false;
process.on('SIGINT', () => (stop = true));
process.on('SIGTERM', () => (stop = true));
try {
  while (!stop) {
    const { job } = await call<{ job: Job | null }>('POST', '/runner/claim', { runner: name });
    if (job) {
      await work(browser, job);
      continue;
    }
    const x = await nextExploration();
    if (x) {
      await walk(browser, x);
      continue;
    }
    if (once) break;
    await new Promise((r) => setTimeout(r, idle));
  }
} finally {
  await browser.close();
}

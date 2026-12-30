#!/usr/bin/env node
/**
 * Trace browser runner. Claims queued plain-English test cases from Trace, follows their
 * steps in Chromium, and records each result with a screenshot per step.
 *
 *   TRACE_URL=https://trace.example.com TRACE_TOKEN=... TRACE_WORKSPACE=... node dist/main.js [--once] [--headed] [--projects ~/code]
 *
 * CHROMIUM_PATH points at the browser; without it the runner looks in the usual places.
 * --projects gives it a folder with git projects, whose own tests it may then read and run.
 * --once exits when the queue is empty instead of waiting for more work.
 */
import { existsSync, statSync } from 'node:fs';
import { availableParallelism, hostname } from 'node:os';
import { chromium, type Browser, type BrowserContextOptions } from 'playwright-core';
import { runCase, type Pictures, type PlannedStep } from './execute.js';
import { Live } from './live.js';
import { Sender } from './moves.js';
import { Recording } from './video.js';
import { SignedIn, type First } from './sign-in.js';
import { credentials, type SiteLogin } from './site-login.js';
import { explore } from './explore.js';
import { stopAll } from './code.js';
import { LocalProjects } from './local.js';
import { givenFolders } from './projects.js';

const api = (process.env.TRACE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const token = process.env.TRACE_TOKEN ?? '';
const workspace = process.env.TRACE_WORKSPACE ?? '';
const name = process.env.RUNNER_NAME ?? hostname();
const once = process.argv.includes('--once');
const headed = process.argv.includes('--headed');
const video = process.env.RUNNER_VIDEO !== 'off';
/** Tests followed at the same time, each in a browser window of its own. */
const parallel = Math.min(20, Math.max(1, Math.floor(Number(process.env.RUNNER_PARALLEL)) || Math.min(3, Math.ceil(availableParallelism() / 2))));
const idle = Number(process.env.RUNNER_IDLE_MS ?? 3000);

const folders = (() => {
  try {
    return givenFolders(process.argv.slice(2), process.env.TRACE_PROJECTS);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }
})();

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
const VERSION = '5';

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
  /** For a site that makes the browser ask before it opens. */
  login?: SiteLogin;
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
  login?: SiteLogin;
}

const SIZE = { width: 1280, height: 800 };
/** Steps that need no page have nothing to film. */
const API_STEPS = new Set(['request', 'header', 'status', 'json', 'body', 'notBody', 'faster', 'save']);

/** The pages this runner has sent a picture of, for the runs it works on. One picture of each is enough. */
const pictured = new Map<string, Set<string>>();
function pagesOf(run: string): Set<string> {
  const pages = pictured.get(run) ?? new Set<string>();
  pictured.delete(run);
  pictured.set(run, pages);
  if (pictured.size > 10) pictured.delete(pictured.keys().next().value!);
  return pages;
}

const signedIn = new SignedIn();

async function work(browser: Browser, job: Job) {
  const httpCredentials = await credentials(job.login);
  let storageState: BrowserContextOptions['storageState'];
  if (job.first) {
    try {
      storageState = await signedIn.state(browser, job.runRef, job.baseUrl, job.first, { variables: job.variables, secrets: job.secrets, heal: job.heal }, { viewport: SIZE, httpCredentials });
    } catch (e) {
      const message = (e as Error).message.split('\n')[0];
      await call('POST', `/runner/jobs/${job.id}/result`, { status: 'blocked', message, steps: [], runner: name });
      console.error(`${job.runRef} ${job.caseRef} blocked: ${message}`);
      return;
    }
  }
  const context = await browser.newContext({ viewport: SIZE, storageState, httpCredentials });
  const page = await context.newPage();
  // A test counts without its video, so nothing about one ever fails it.
  const without = (e: Error) => (console.error(`${job.caseRef}: no video: ${e.message.split('\n')[0]}`), null);
  const seen = job.steps.some((s) => s.actions.some((a) => !API_STEPS.has(a.do)));
  const live = new Live((jpeg) => call('POST', `/runner/jobs/${job.id}/screen`, jpeg, 'image/jpeg', 10_000));
  const film = video && seen ? await Recording.start(page, SIZE.width, SIZE.height, live.show).catch(without) : null;
  const watcher = new Sender(
    (moves) => call('POST', `/runner/jobs/${job.id}/moves`, { moves }, undefined, 10_000),
    (path, jpeg) => call('POST', `/runner/jobs/${job.id}/pages?path=${encodeURIComponent(path)}`, jpeg, 'image/jpeg', 10_000),
    pagesOf(job.runRef),
  );
  try {
    const outcome = await runCase(page, job.baseUrl, job.steps, async (index, jpeg) => {
      await call('POST', `/runner/jobs/${job.id}/shots/${index}`, jpeg, 'image/jpeg');
    }, { variables: job.variables, secrets: job.secrets, heal: job.heal, pictures: picturesOf(job.id), since: film?.started, watcher });
    live.end();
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
    live.end();
    await context.close();
  }
}

async function walk(browser: Browser, x: Exploration) {
  const context = await browser.newContext({ viewport: SIZE, httpCredentials: await credentials(x.login) });
  const page = await context.newPage();
  let result: unknown;
  try {
    if (x.steps.length) {
      const first = await runCase(page, x.baseUrl, x.steps, async () => {}, { variables: x.variables, secrets: x.secrets });
      if (first.status !== 'passed') throw new Error(`The steps before exploring didn't work. ${first.message}`);
    }
    // Each page shows in Trace as soon as it is seen. Everything is sent again at the end, so one that is lost does no harm.
    result = await explore(page, x.baseUrl, x.startPath, x.maxPages, async (seen, jpeg) => {
      try {
        await call('POST', `/runner/explorations/${x.id}/pages`, { page: seen }, undefined, 10_000);
        if (jpeg) await call('POST', `/runner/explorations/${x.id}/pictures?path=${encodeURIComponent(seen.path)}`, jpeg, 'image/jpeg', 10_000);
      } catch (e) {
        console.error(`${seen.path}: ${(e as Error).message.split('\n')[0]}`);
      }
    });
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

/** Reads and runs the tests in people's code, one project at a time. */
async function localWorker(local: LocalProjects) {
  let replaced = false;
  while (!stop && !replaced) {
    const did = await local.work().catch((e: Error) => {
      if (/: 409 /.test(e.message)) {
        console.error(`No more tests from code here: another runner called ${name} was started. Give each its own RUNNER_NAME.`);
        return (replaced = true);
      }
      if (once || /: 40[134] /.test(e.message)) throw e;
      console.error(`Trace can't be reached, trying again: ${e.message.split('\n')[0]}`);
      return false;
    });
    if (!did && once) break;
    if (!did) await new Promise((r) => setTimeout(r, idle));
  }
}

const executablePath = browserPath();
// In a container Chromium can't make its own sandbox; on a person's own Mac it can, and should.
const args = process.platform === 'darwin' ? [] : ['--no-sandbox'];
const browser = await chromium.launch({ executablePath, headless: !headed, args, slowMo: Number(process.env.RUNNER_SLOW) || 0 }).catch(async (e: Error) => {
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
console.log(`runner ${name} ready (${executablePath ?? 'bundled browser'}), ${parallel} at a time, asking ${api} for work`);
let stop = false;
const end = () => {
  stop = true;
  stopAll();
};
process.on('SIGINT', end);
process.on('SIGTERM', end);
process.on('exit', stopAll);
const local = folders.length ? new LocalProjects(call, browser, folders, { runner: name, headed, video, pagesOf }) : null;
if (local) console.log(`${await local.tell()} git projects in ${folders.join(', ')}`);
let connected = false;
/** Takes one piece of work after another. Only the first looks for apps to explore. */
async function worker(first: boolean) {
  while (!stop) {
    const claimed = await call<{ job: Job | null }>('POST', '/runner/claim', { runner: name }).then((r) => ((connected = true), r), (e: Error) => {
      // Trace may be restarting. The tests at work go on, so this only waits; a token that was ended stops it.
      if (once || !connected || /: 40[13] /.test(e.message)) throw e;
      console.error(`Trace can't be reached, trying again: ${e.message.split('\n')[0]}`);
      return null;
    });
    if (!claimed) {
      await new Promise((r) => setTimeout(r, 5000));
      continue;
    }
    const { job } = claimed;
    if (job) {
      await work(browser, job);
      continue;
    }
    const x = first ? await nextExploration() : null;
    if (x) {
      await walk(browser, x);
      continue;
    }
    if (once) break;
    await new Promise((r) => setTimeout(r, idle));
  }
}
try {
  await Promise.all([...Array.from({ length: parallel }, (_, i) => worker(i === 0)), ...(local ? [localWorker(local)] : [])]);
} finally {
  await browser.close();
}

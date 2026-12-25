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
import { chromium, type Browser } from 'playwright-core';
import { runCase, type PlannedStep } from './execute.js';

const api = (process.env.TRACE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const token = process.env.TRACE_TOKEN ?? '';
const workspace = process.env.TRACE_WORKSPACE ?? '';
const name = process.env.RUNNER_NAME ?? hostname();
const once = process.argv.includes('--once');
const headed = process.argv.includes('--headed');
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

async function call<T>(method: string, path: string, body?: unknown, type = 'application/json'): Promise<T> {
  const res = await fetch(`${api}/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'x-trace-workspace': workspace, 'content-type': type },
    body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : new Uint8Array(body as Buffer),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : null) as T;
}

interface Job {
  id: string;
  runRef: string;
  caseRef: string;
  title: string;
  baseUrl: string;
  steps: PlannedStep[];
}

async function work(browser: Browser, job: Job) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  try {
    const outcome = await runCase(page, job.baseUrl, job.steps, async (index, jpeg) => {
      await call('POST', `/runner/jobs/${job.id}/shots/${index}`, jpeg, 'image/jpeg');
    });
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

const executablePath = browserPath();
// In a container Chromium can't make its own sandbox; on a person's own Mac it can, and should.
const args = process.platform === 'darwin' ? [] : ['--no-sandbox'];
const browser = await chromium.launch({ executablePath, headless: !headed, args }).catch(async (e: Error) => {
  if (!once) throw e;
  // Nobody watches a runner that is started for each run, so the results say why nothing ran.
  const message = executablePath ? `The browser did not start: ${e.message.split('\n')[0]}` : 'No browser to run this in. Install Google Chrome on the computer that runs Trace, then run it again.';
  for (;;) {
    const { job } = await call<{ job: Job | null }>('POST', '/runner/claim', { runner: name });
    if (!job) process.exit(0);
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
    if (once) break;
    await new Promise((r) => setTimeout(r, idle));
  }
} finally {
  await browser.close();
}

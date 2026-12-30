import { randomUUID } from 'node:crypto';
import type { Browser } from 'playwright-core';
import { mapOf } from './codemap.js';
import { type CodeTest, listTests, type Listing, runTests, type Status } from './code.js';
import { Live } from './live.js';
import { Sender } from './moves.js';
import { describe, gitFolders, type GitProject, type Tool } from './projects.js';
import { Follower } from './trace.js';
import { film } from './video.js';

/** Tests that live in the code of git projects on this computer: Trace asks, and this reads or runs them. */

type Call = <T>(method: string, path: string, body?: unknown, type?: string, wait?: number) => Promise<T>;

interface Work {
  /** Projects whose tests Trace wants to know. */
  read: { id: string; path: string }[];
  /** Projects whose pages it wants to know, for a test plan. */
  plan?: { id: string; path: string }[];
  run: { id: string; ref: string; project: { id: string; path: string }; jobs: { id: string; key: string }[] } | null;
}

interface Step {
  title: string;
  at: number;
  ms?: number;
  error?: string;
}

/** Step pictures of one test; the step that failed always has one. */
const MOST_SHOTS = 40;

export class LocalProjects {
  private found = new Map<string, GitProject>();
  private looked = 0;
  /** This start of the runner: Trace gives work only to the newest one with its name. */
  private readonly me: { runner: string; session: string };

  constructor(
    private readonly call: Call,
    private readonly browser: Browser,
    private readonly folders: string[],
    private readonly opts: { runner: string; headed: boolean; video: boolean; pagesOf: (run: string) => Set<string> },
  ) {
    this.me = { runner: opts.runner, session: randomUUID() };
  }

  /** Tells Trace which projects are here. Only names, folders and tools: tests are read when a person has chosen a project. */
  async tell(): Promise<number> {
    const projects = await Promise.all(gitFolders(this.folders).map(describe));
    this.found = new Map(projects.map((p) => [p.path, p]));
    await this.call('POST', '/runner/code/projects', { ...this.me, first: !this.looked, projects: projects.map(({ commit: _, site: __, ...p }) => p) });
    this.looked = Date.now();
    return projects.length;
  }

  /** Does what waits. False when there was nothing. */
  async work(): Promise<boolean> {
    if (Date.now() - this.looked > 60_000) await this.tell();
    const { read, plan = [], run } = await this.call<Work>('POST', '/runner/code/claim', { ...this.me, plans: true });
    for (const r of read) await this.read(r.id, r.path);
    for (const p of plan) await this.plan(p.id, p.path);
    if (run) await this.run(run);
    return read.length > 0 || plan.length > 0 || !!run;
  }

  private async read(id: string, path: string): Promise<Listing | null> {
    try {
      // Only what is in the folders this runner was given, whatever Trace asks.
      if (!this.found.has(path)) throw new Error('This folder is not among the projects this runner was given');
      const p = await describe(path);
      const listing: Listing = p.tools.length ? await listTests(path, p.name, p.tools) : { tests: [], problems: [] };
      await this.call('POST', `/runner/code/${id}/tests`, { ...listing, tests: listing.tests.map(({ id: _, ...t }) => t), branch: p.branch, commit: p.commit, tools: p.tools, site: p.site });
      console.log(`${p.name}: ${listing.tests.length} tests`);
      return listing;
    } catch (e) {
      await this.call('POST', `/runner/code/${id}/tests`, { error: (e as Error).message.split('\n')[0].slice(0, 500), tests: [], problems: [] });
      return null;
    }
  }

  /** Reads what the pages of an app hold out of its code. The code itself stays here. */
  private async plan(id: string, path: string) {
    try {
      if (!this.found.has(path)) throw new Error('This folder is not among the projects this runner was given');
      const map = mapOf(path);
      const { tests } = await this.call<{ tests: number }>('POST', `/runner/code/${id}/plan`, { map });
      console.log(`${this.found.get(path)!.name}: ${map.pages.length} pages in the code, ${tests} tests planned`);
    } catch (e) {
      await this.call('POST', `/runner/code/${id}/plan`, { error: (e as Error).message.split('\n')[0].slice(0, 500) || 'The code could not be read' });
    }
  }

  private async run(run: NonNullable<Work['run']>) {
    const alive = setInterval(() => void this.call('POST', `/runner/code/alive`, this.me).catch(() => {}), 60_000);
    const left = new Map(run.jobs.map((j) => [j.key, j.id]));
    const reports: Promise<unknown>[] = [];
    try {
      // The code may have changed since the tests were read, and a test is found by its line.
      const listing = await this.read(run.project.id, run.project.path);
      const tests = (listing?.tests ?? []).filter((t) => left.has(t.key));
      const groups = new Map<string, { tool: Tool; tests: CodeTest[] }>();
      for (const t of tests) {
        const at = `${t.tool} ${t.dir}`;
        const g = groups.get(at) ?? { tool: { tool: t.tool, dir: t.dir }, tests: [] };
        groups.set(at, g);
        g.tests.push(t);
      }
      const known = new Set(tests.map((t) => t.key));
      for (const [key, id] of left) if (!known.has(key)) reports.push(this.missed(id, listing ? 'This test is no longer in the code' : 'The tests of this project could not be read'));
      for (const g of groups.values()) {
        const mine = new Map(g.tests.map((t) => [t.key, left.get(t.key)!]));
        const said = await this.group(run, g.tool, g.tests, mine, reports).catch((e: Error) => e.message.split('\n')[0]);
        for (const id of mine.values()) reports.push(this.missed(id, `It did not run. ${said}`));
      }
      await Promise.all(reports);
      console.log(`${run.ref} ${run.jobs.length} tests done`);
    } finally {
      clearInterval(alive);
    }
  }

  private async missed(job: string, message: string) {
    await this.call('POST', `/runner/jobs/${job}/start`, {});
    await this.call('POST', `/runner/jobs/${job}/result`, { status: 'blocked', message: message.slice(0, 4000), steps: [], runner: this.opts.runner });
  }

  /** Runs tests of one tool; those that are over leave `left`. */
  private group(run: NonNullable<Work['run']>, tool: Tool, tests: CodeTest[], left: Map<string, string>, reports: Promise<unknown>[]) {
    const now = new Map<string, Watched>();
    return runTests(run.project.path, tool, tests, this.opts.headed, {
      start: (t, at, out) => {
        const job = left.get(t.key);
        if (!job) return;
        // Tried again after it failed: only the last try counts.
        now.get(t.key)?.drop();
        now.set(t.key, new Watched(this.call, job, t, at, out, this.opts.pagesOf(run.ref)));
      },
      step: (t, _, title, at) => now.get(t.key)?.step(title, at),
      stepEnd: (t, n, ms, error) => now.get(t.key)?.stepEnd(n, ms, error),
      look: () => now.forEach((w) => w.look()),
      end: (t, status, ms, error, trace) => {
        const w = now.get(t.key);
        if (!w) return;
        now.delete(t.key);
        left.delete(t.key);
        reports.push(w.end(this.browser, status, ms, error, trace, this.opts).then(
          () => console.log(`${run.ref} ${t.titles.join(' > ')} ${status}`),
          (e: Error) => console.error(`${run.ref} ${t.titles.join(' > ')}: ${e.message.split('\n')[0]}`),
        ));
      },
    });
  }
}

/** One test while it runs, and what Trace is told about it. */
class Watched {
  private readonly steps: Step[] = [];
  private readonly follower: Follower | null;
  private readonly live: Live;
  private readonly sender: Sender;
  private readonly started: Promise<unknown>;
  private told = 0;
  private over = false;
  private telling: Promise<unknown>;

  constructor(private readonly call: Call, private readonly job: string, private readonly test: CodeTest, private readonly at: number, out: string, pages: Set<string>) {
    this.started = call('POST', `/runner/jobs/${job}/start`, {});
    this.started.catch(() => {});
    this.telling = this.started.catch(() => {});
    this.live = new Live(async (jpeg) => (await this.started, call('POST', `/runner/jobs/${job}/screen`, jpeg, 'image/jpeg', 10_000)));
    this.sender = new Sender(
      async (moves) => (await this.started, !this.over && call('POST', `/runner/jobs/${job}/moves`, { moves }, undefined, 10_000)),
      async (path, jpeg) => (await this.started, !this.over && call('POST', `/runner/jobs/${job}/pages?path=${encodeURIComponent(path)}`, jpeg, 'image/jpeg', 10_000)),
      pages,
    );
    this.follower = test.tool === 'playwright' ? new Follower(out, test.id, this.live.show, this.sender, (when) => Math.max(1, this.steps.filter((s) => s.at <= when + 5).length)) : null;
  }

  step(title: string, at: number) {
    if (this.steps.length >= 1000) return;
    this.steps.push({ title, at });
    this.tell();
  }

  /** Sends the words of its steps, for who watches. */
  private tell() {
    this.telling = this.telling.then(async () => {
      if (this.over || this.told === this.steps.length) return;
      const steps = this.steps.slice(this.told).map((s, i) => ({ index: this.told + i + 1, action: s.title }));
      this.told = this.steps.length;
      await this.call('POST', `/runner/jobs/${this.job}/steps`, { steps });
    }).catch(() => {});
  }

  stepEnd(n: number, ms: number, error?: string) {
    const s = this.steps[n - 1];
    if (s) Object.assign(s, { ms, error });
  }

  look() {
    this.follower?.read();
  }

  /** It begins again: nothing more is told about this try. */
  drop() {
    this.over = true;
    this.live.end();
  }

  async end(browser: Browser, status: Status, ms: number, error: string | undefined, trace: string | undefined, opts: { runner: string; video: boolean }) {
    const f = this.follower;
    // Now, while the files are there.
    f?.finish(trace);
    if (status === 'failed') f?.stop(reasonOf(error ?? 'It failed'));
    this.live.end();
    await this.started;
    await this.telling;
    await this.sender.done();
    const zero = f?.frames[0]?.at ?? this.at;
    const failed = this.steps.findIndex((s) => s.error);
    if (f?.frames.length) {
      for (const [i, s] of this.steps.entries()) {
        const jpeg = (i < MOST_SHOTS || i === failed) && f.at(s.at + (s.ms ?? 0) + 50);
        if (jpeg) await this.call('POST', `/runner/jobs/${this.job}/shots/${i + 1}`, Buffer.from(jpeg, 'base64'), 'image/jpeg').catch(() => {});
      }
      if (opts.video) await this.film(browser, f, zero, ms).catch((e: Error) => console.error(`${this.test.titles.at(-1)}: no video: ${e.message.split('\n')[0]}`));
    }
    await this.call('POST', `/runner/jobs/${this.job}/result`, {
      status, durationMs: ms, message: (failed >= 0 && error ? `${this.steps[failed].title}: ${reasonOf(error)}\n\n${error}` : error)?.slice(0, 4000), runner: opts.runner,
      steps: this.steps.map((s, i) => ({
        index: i + 1, status: s.error ? 'failed' : 'passed', ms: Math.max(0, s.ms ?? 0), at: Math.max(0, Math.round(s.at - zero)),
        ...(s.error ? { note: s.error.slice(0, 2000) } : {}),
      })),
    });
  }

  private async film(browser: Browser, f: Follower, zero: number, ms: number) {
    const [width, height] = sizeOf(Buffer.from(f.frames[0].jpeg, 'base64')) ?? [800, 450];
    const taken = f.frames.map((x) => ({ at: Math.max(0, Math.round(x.at - zero)), jpeg: x.jpeg }));
    const webm = await film(browser, taken, Math.max(taken.at(-1)!.at + 400, Math.min(this.at + ms - zero, 10 * 60_000)), width, height);
    if (webm) await this.call('POST', `/runner/jobs/${this.job}/video`, webm, 'video/webm');
  }
}

/** What went wrong, in the one line of an error that says it. */
export function reasonOf(error: string): string {
  const lines = error.split('\n').map((l) => l.replace(/^\s*(?:\w*Error: )?/, '').trim()).filter(Boolean);
  // Playwright says first which check it was, and what was wrong further down.
  return (/ failed$/.test(lines[0] ?? '') && (lines.find((l) => /^element\(s\) not found|^Received/.test(l)) ?? null)) || lines[0] || 'It failed';
}

/** Width and height, from the head of a JPEG; both even, as a video has them. */
export function sizeOf(jpeg: Buffer): [number, number] | null {
  for (let at = 2; at + 9 < jpeg.length && jpeg[at] === 0xff; at += 2 + jpeg.readUInt16BE(at + 2)) {
    const kind = jpeg[at + 1];
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return [jpeg.readUInt16BE(at + 7) & ~1, jpeg.readUInt16BE(at + 5) & ~1];
  }
  return null;
}

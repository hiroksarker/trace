import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Tool } from './projects.js';
import { Tail } from './trace.js';

/**
 * Lists and runs the tests of a project with the tools the project has installed. Only these fixed commands are ever
 * started, without a shell, in a folder the person gave this runner.
 */

export interface CodeTest {
  /** The same test has the same key each time the code is read. */
  key: string;
  /** What this test is called in a JUnit report from CI. */
  ciKey?: string;
  tool: Tool['tool'];
  dir: string;
  file: string;
  line: number | null;
  /** The groups it is in, and its own name last. */
  titles: string[];
  /** The browser or device it is for, when the project names more than one. */
  variant: string;
  /** What the tool itself calls it. */
  id: string;
}

export interface Listing {
  tests: CodeTest[];
  /** What couldn't be read, in words for a person. */
  problems: string[];
}

export type Status = 'passed' | 'failed' | 'blocked' | 'skipped';

const LIST_TIME = 3 * 60_000;
const RUN_TIME = 60 * 60_000;
export const MOST_TESTS = 5000;
const NAME = { playwright: 'Playwright', jest: 'Jest', vitest: 'Vitest', cypress: 'Cypress' };
const PACKAGE = { playwright: '@playwright/test', jest: 'jest', vitest: 'vitest', cypress: 'cypress' };
const NEVER = 'trace reads the names of tests and runs none of them';
const here = (file: string) => fileURLToPath(new URL(file, import.meta.url));

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const plain = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');

/** A folder or file of a project; an error for one outside it. */
export function within(project: string, path: string): string {
  const full = join(project, path);
  const r = relative(project, full);
  if (isAbsolute(path) || isAbsolute(r) || r === '..' || r.startsWith(`..${sep}`)) throw new Error(`${path} is not in the project`);
  return full;
}

function packageOf(tool: Tool['tool'], dir: string): { folder: string; version: string } {
  try {
    const file = createRequire(join(dir, 'package.json')).resolve(`${PACKAGE[tool]}/package.json`);
    return { folder: dirname(file), version: (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version };
  } catch {
    throw new Error(`${NAME[tool]} isn't installed. Run the project's install command, such as npm install, there first`);
  }
}

/** An error as its reader needs it: the project's own lines, without where it is on this computer. */
export const readable = (project: string, error: string) =>
  plain(error).split('\n').filter((l) => !/^\s+at .*(?:node_modules|node:internal|<anonymous>)/.test(l)).join('\n').replaceAll(`file://${project}/`, '').replaceAll(`${project}/`, '').trim();

const running = new Set<ChildProcess>();
function stop(child: ChildProcess, signal: NodeJS.Signals) {
  try {
    // With everything it started, such as a server for the app.
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid!, signal);
  } catch {
    // It is gone.
  }
}
/** Ends what still runs in projects. */
export const stopAll = () => running.forEach((c) => stop(c, 'SIGKILL'));

/** Runs one tool to its end. `look` is called now and then, and once more after it. */
async function run(dir: string, script: string, args: string[], report: string, time: number, look: () => void): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env, TRACE_REPORT: report, FORCE_COLOR: '0' };
  // The project's code gets nothing that opens Trace.
  for (const k of Object.keys(env)) if (/^(?:TRACE|RUNNER)_/.test(k) && k !== 'TRACE_REPORT') delete env[k];
  const child = spawn(process.execPath, [script, ...args], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  running.add(child);
  let said = '';
  const hear = (b: Buffer) => (said = (said + b.toString()).slice(-20_000));
  child.stdout!.on('data', hear);
  child.stderr!.on('data', hear);
  const late = setTimeout(() => {
    said += `\nIt was stopped after ${time / 60_000} minutes`;
    stop(child, 'SIGTERM');
    setTimeout(() => stop(child, 'SIGKILL'), 5000).unref();
  }, time);
  const looking = setInterval(look, 200);
  try {
    await new Promise<void>((done, fail) => {
      child.on('error', fail);
      child.on('exit', () => done());
    });
    look();
  } finally {
    clearTimeout(late);
    clearInterval(looking);
    running.delete(child);
    stop(child, 'SIGKILL');
  }
  return plain(said).trim();
}

/** A folder for one start of a tool, gone afterwards. */
async function scratch<T>(use: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'trace-runner-'));
  try {
    return await use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

const lastWords = (said: string) => {
  const lines = said.split('\n').map((l) => l.trim()).filter((l) => l && !/^(?:at |●)/.test(l));
  return (lines.find((l) => /error|cannot|not found/i.test(l)) ?? lines.at(-1) ?? 'it said nothing').slice(0, 300);
};

/** Jest and Vitest say below their error what was expected; people look for that first. */
const compared = (error: string) => {
  const [want, got] = [/^\s*Expected[^:\n]*: (.+)$/m, /^\s*Received[^:\n]*: (.+)$/m].map((r) => r.exec(error)?.[1]);
  return want && got ? `Expected ${want}, received ${got}\n\n${error}` : error;
};

const firstWords = (said: string) => (said.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('●')) ?? 'it has a mistake').slice(0, 300);

interface Named {
  file: string;
  line?: number | null;
  titles: string[];
  variant?: string;
  id?: string;
  root?: string;
}

function toTests(name: string, project: string, t: Tool, found: Named[]): CodeTest[] {
  const seen = new Set<string>();
  const variants = new Set(found.map((f) => f.variant ?? '')).size > 1;
  return found.flatMap((f) => {
    const file = relative(project, f.file).split(sep).join('/');
    const variant = variants ? f.variant ?? '' : '';
    const key = `${[name + '/' + file, ...f.titles].join(' > ')}${variant ? ` [${variant}]` : ''}`.slice(0, 900);
    // Two tests with one name can't be told apart.
    if (file.startsWith('..') || seen.has(`${t.tool} ${key}`)) return [];
    seen.add(`${t.tool} ${key}`);
    const ciKey = t.tool === 'playwright' && f.root ? `${relative(f.root, f.file).split(sep).join('/')} > ${f.titles.join(' › ')}` : undefined;
    return [{ key, ciKey, tool: t.tool, dir: t.dir, file, line: f.line ?? null, titles: f.titles, variant, id: f.id ?? key }];
  });
}

/** What Jest and Vitest say about their tests: the same words, told in two ways. */
interface Told extends Named {
  status: string;
  ms?: number;
  error?: string;
}

async function jest(dir: string, args: string[], look?: (t: Told[]) => void, time = LIST_TIME): Promise<{ told: Told[]; broken: string[]; said: string }> {
  const { folder } = packageOf('jest', dir);
  return scratch(async (tmp) => {
    const report = join(tmp, 'report');
    const tail = new Tail(report);
    const told: Told[] = [];
    const broken: string[] = [];
    const said = await run(dir, join(folder, 'bin', 'jest.js'), [...args, '--testLocationInResults', '--passWithNoTests', '--coverage=false', '--watchAll=false', `--reporters=${here('jest-reporter.cjs')}`], report, time, () => {
      for (const f of tail.read()) {
        if (f.error) broken.push(`${relative(dir, f.file)}: ${firstWords(readable(dir, f.error))}`);
        const some = f.tests.map((t: Told) => ({ ...t, file: f.file }));
        told.push(...some);
        look?.(some);
      }
    });
    return { told, broken, said };
  });
}

async function vitest(dir: string, args: string[], time = LIST_TIME): Promise<{ told: Told[]; broken: string[]; said: string }> {
  const { folder } = packageOf('vitest', dir);
  return scratch(async (tmp) => {
    const out = join(tmp, 'report.json');
    const said = await run(dir, join(folder, 'vitest.mjs'), ['run', ...args, '--passWithNoTests', '--coverage.enabled=false', '--reporter=json', `--outputFile=${out}`], join(tmp, 'none'), time, () => {});
    if (!existsSync(out)) return { told: [], broken: [], said };
    const files = (JSON.parse(readFileSync(out, 'utf8')) as { testResults: { name: string; message?: string; status: string; assertionResults: { ancestorTitles: string[]; title: string; status: string; duration?: number; failureMessages?: string[]; location?: { line: number } }[] }[] }).testResults;
    return {
      said,
      broken: files.filter((f) => f.message && !f.assertionResults.length).map((f) => `${relative(dir, f.name)}: ${firstWords(readable(dir, f.message!))}`),
      told: files.flatMap((f) => f.assertionResults.map((t) => ({
        file: f.name, titles: [...t.ancestorTitles.filter(Boolean), t.title], status: t.status, ms: t.duration, error: t.failureMessages?.[0], line: t.location?.line,
      }))),
    };
  });
}

/** Reads the tests of a project. Its files are loaded, as its own tool does that; no test runs. */
export async function listTests(project: string, name: string, tools: Tool[]): Promise<Listing> {
  const all: CodeTest[] = [];
  const problems: string[] = [];
  for (const t of tools) {
    const where = `${NAME[t.tool]}${t.dir ? ` in ${t.dir}` : ''}`;
    try {
      const dir = within(project, t.dir);
      if (t.tool === 'cypress') {
        problems.push(`${where}: Trace can't run Cypress tests yet`);
      } else if (t.tool === 'playwright') {
        const { folder } = packageOf('playwright', dir);
        await scratch(async (tmp) => {
          const report = join(tmp, 'report');
          const tail = new Tail(report);
          let found: Named[] | null = null;
          const wrong: string[] = [];
          const said = await run(dir, join(folder, 'cli.js'), ['test', '--list', `--reporter=${here('playwright-reporter.cjs')}`], report, LIST_TIME, () => {
            for (const e of tail.read()) {
              if (e.e === 'tests') found = e.tests;
              if (e.e === 'error') wrong.push(lastWords(plain(e.message)));
            }
          });
          if (!found && !wrong.length) throw new Error(lastWords(said));
          problems.push(...wrong.map((w) => `${where}: ${w}`));
          all.push(...toTests(name, project, t, found ?? []));
        });
      } else {
        const { told, broken, said } = await (t.tool === 'jest' ? jest(dir, ['-t', NEVER]) : vitest(dir, ['-t', NEVER]));
        if (!told.length && !broken.length && /error/i.test(said)) throw new Error(lastWords(said));
        problems.push(...broken.map((b) => `${where}: ${b}`));
        all.push(...toTests(name, project, t, told));
      }
    } catch (e) {
      problems.push(`${where}: ${(e as Error).message.split('\n')[0]}`);
    }
  }
  // Two tools can both find a test.
  const tests = [...new Map(all.map((t) => [t.key, t])).values()];
  if (tests.length > MOST_TESTS) problems.push(`Only the first ${MOST_TESTS} of ${tests.length} tests are shown`);
  return { tests: tests.slice(0, MOST_TESTS), problems: problems.slice(0, 20).map((p) => p.slice(0, 500)) };
}

/** What happens to a test while it runs. */
export interface Hears {
  start(test: CodeTest, at: number, out: string): void;
  step?(test: CodeTest, n: number, title: string, at: number): void;
  stepEnd?(test: CodeTest, n: number, ms: number, error?: string): void;
  end(test: CodeTest, status: Status, ms: number, error?: string, trace?: string): void;
  /** Called about five times a second while tests are at work. */
  look?(): void;
}

/** The words on a button or field, from the way Playwright finds it. */
const called = (locator: string): string | null => {
  const names = [...locator.matchAll(/getBy(?:Role\([^)]*?name: |\w+\()(['"`])(.*?)\1/g)];
  return names.at(-1)?.[2] ?? null;
};

/** A step of Playwright in plain words. A value typed into a field for a password isn't told. */
export function inWords(title: string, more = ''): string {
  if (!more) return title.replace(/((?:pass(?:word|code|phrase)|secret|token|otp|pin|cvc)\b.*?\.(?:fill|type|pressSequentially))\(.*\)/i, '$1("•••")');
  const what = called(more);
  const it = what === null ? more : `"${what}"`;
  if (title === 'Navigate') return `Go to ${more}`;
  if (title === 'Expect "toBeVisible"') return `See ${it}`;
  const check = /^Expect "(not )?to(\w+)"$/.exec(title);
  if (check) return `Check ${it}: ${check[1] ?? ''}to${check[2].replace(/([A-Z])/g, ' $1').toLowerCase()}`;
  const typed = /^(?:Fill|Type) (".*")$/s.exec(title);
  if (typed) return `Type ${/pass(?:word|code|phrase)|secret|token|\botp\b|\bpin\b|cvc|cvv/i.test(more) ? '"•••"' : typed[1]} into ${it}`;
  return `${title} ${it}`;
}

/**
 * Runs some tests of one tool. They are given as they are in the code now. Resolves with what the tool said, for tests that
 * it never came to.
 */
export async function runTests(project: string, t: Tool, tests: CodeTest[], headed: boolean, hears: Hears): Promise<string> {
  const dir = within(project, t.dir);
  const files = [...new Set(tests.map((x) => within(project, x.file)))];
  if (t.tool === 'playwright') {
    const { folder } = packageOf('playwright', dir);
    const by = new Map(tests.map((x) => [x.id, x]));
    const variants = [...new Set(tests.map((x) => x.variant).filter(Boolean))];
    return scratch(async (tmp) => {
      const report = join(tmp, 'report');
      const out = join(tmp, 'results');
      const tail = new Tail(report);
      const wrong: string[] = [];
      const places = [...new Set(tests.map((x) => `${escaped(within(project, x.file))}${x.line ? `:${x.line}` : ''}`))];
      const said = await run(
        dir, join(folder, 'cli.js'),
        ['test', ...places, ...variants.map((v) => `--project=${v}`), `--reporter=${here('playwright-reporter.cjs')}`, '--trace=on', `--output=${out}`, ...(headed ? ['--headed'] : [])],
        report, RUN_TIME, () => {
          for (const e of tail.read()) {
            if (e.e === 'error') wrong.push(lastWords(plain(e.message)));
            const x = by.get(e.id);
            if (!x) continue;
            if (e.e === 'start') hears.start(x, e.at, out);
            else if (e.e === 'step') hears.step?.(x, e.n, inWords(plain(e.title), e.more && plain(e.more)).replace(/\s+/g, ' ').slice(0, 500), e.at);
            else if (e.e === 'stepEnd') hears.stepEnd?.(x, e.n, Math.round(e.ms), e.error && readable(project, e.error));
            else if (e.e === 'end') hears.end(x, e.status, Math.round(e.ms), e.error && readable(project, e.error), e.trace);
          }
          hears.look?.();
        },
      );
      return wrong[0] ?? lastWords(said);
    });
  }
  // Jest and newer Vitests put different signs between the names of the groups.
  const only = tests.length <= 40 ? ['-t', `^(${tests.map((x) => x.titles.map(escaped).join('(?: > | )')).join('|')})$`] : [];
  const by = new Map(tests.map((x) => [JSON.stringify([within(project, x.file), ...x.titles]), x]));
  const tell = (told: Told[]) => {
    for (const r of told) {
      const x = by.get(JSON.stringify([r.file, ...r.titles]));
      if (!x) continue;
      hears.start(x, Date.now(), '');
      const status = r.status === 'passed' ? 'passed' : r.status === 'failed' ? 'failed' : 'skipped';
      hears.end(x, status, Math.round(r.ms ?? 0), r.error && compared(readable(project, r.error)));
    }
  };
  if (t.tool === 'jest') {
    const { broken, said } = await jest(dir, ['--runTestsByPath', ...files, ...only], tell, RUN_TIME);
    return broken[0] ?? lastWords(said);
  }
  const { told, broken, said } = await vitest(dir, [...files, ...only], RUN_TIME);
  tell(told);
  return broken[0] ?? lastWords(said);
}

/* Loaded by Playwright inside a project: it writes down what each test does, one line of JSON at a time. */
import { appendFileSync } from 'node:fs';

const file = process.env.TRACE_REPORT!;
const say = (line: unknown) => appendFileSync(file, `${JSON.stringify(line)}\n`);
const KINDS = new Set(['pw:api', 'expect', 'test.step']);

/** Steps a person wrote: not those inside another, nor what Playwright does to set a test up. */
const counts = (step: any): boolean => {
  if (!KINDS.has(step.category)) return false;
  for (let p = step.parent; p; p = p.parent) if (KINDS.has(p.category) || p.category === 'fixture') return false;
  return true;
};
/** What was wrong, with the line in the code under its first line, as in a stack. */
const words = (e: any): string | undefined => {
  if (!e) return undefined;
  const said = String(e.message ?? e.value ?? 'It stopped with an error');
  const at = e.location && `\n    at ${e.location.file}:${e.location.line}:${e.location.column}`;
  return at ? said.replace(/$|\n/, (end) => `${at}${end}`) : said;
};

module.exports = class {
  private steps = new Map<any, { id: string; n: number }>();
  private count = new Map<string, number>();
  private over = new Set<string>();
  private all: any;

  printsToStdio() {
    return false;
  }

  onBegin(config: any, suite: any) {
    this.all = suite;
    say({
      e: 'tests',
      tests: suite.allTests().map((t: any) => {
        const [, variant, , ...titles] = t.titlePath();
        return { id: t.id, file: t.location.file, line: t.location.line, titles, variant, root: config.rootDir };
      }),
    });
  }

  onTestBegin(test: any, result: any) {
    this.count.set(test.id, 0);
    say({ e: 'start', id: test.id, at: +result.startTime });
  }

  onStepBegin(test: any, _: any, step: any) {
    if (!counts(step)) return;
    const n = (this.count.get(test.id) ?? 0) + 1;
    this.count.set(test.id, n);
    this.steps.set(step, { id: test.id, n });
    say({ e: 'step', id: test.id, n, title: step.title, more: step.subtitle, at: +step.startTime });
  }

  onStepEnd(_: any, __: any, step: any) {
    const s = this.steps.get(step);
    if (s) say({ e: 'stepEnd', ...s, ms: Math.max(0, step.duration), error: words(step.error) });
  }

  onTestEnd(test: any, result: any) {
    // One that fails and is tried again isn't over.
    if (result.status !== 'skipped' && result.status !== test.expectedStatus && result.retry < test.retries) return;
    this.end(test, result);
  }

  private end(test: any, result: any) {
    this.over.add(test.id);
    const status = result.status === 'skipped' ? 'skipped' : result.status === 'interrupted' ? 'blocked' : result.status === test.expectedStatus ? 'passed' : 'failed';
    const wrong = status === 'failed' && result.status === 'passed' ? 'It passed, but the code says that it should fail' : result.status === 'timedOut' ? `It took longer than ${test.timeout / 1000} seconds. ${words(result.error) ?? ''}` : words(result.error);
    say({ e: 'end', id: test.id, status, ms: result.duration, error: wrong, trace: result.attachments.find((a: any) => a.name === 'trace')?.path });
  }

  onError(error: any) {
    say({ e: 'error', message: words(error) });
  }

  onEnd() {
    for (const t of this.all?.allTests() ?? []) if (t.results.length && !this.over.has(t.id)) this.end(t, t.results.at(-1));
  }
};

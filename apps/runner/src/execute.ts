import { randomBytes } from 'node:crypto';
import type { Locator, Page } from 'playwright-core';
import { asText, at, put, putJson, send, type Answer } from './api.js';
import { Trail, type Watcher } from './moves.js';
import { sameThing } from './names.js';
import { listen, type Problem } from './problems.js';
import { compare, steadyPicture, type Area } from './visual.js';

/** The actions Trace sends; the same shapes as apps/api/src/browser/steps.ts. */
export type BrowserAction =
  | { do: 'goto'; url: string }
  | { do: 'click'; target: string }
  | { do: 'fill'; target: string; value: string }
  | { do: 'select'; target: string; value: string }
  | { do: 'check'; target: string }
  | { do: 'uncheck'; target: string }
  | { do: 'press'; key: string }
  | { do: 'wait'; ms: number }
  | { do: 'see'; text: string }
  | { do: 'notSee'; text: string }
  | { do: 'url'; contains: string }
  | { do: 'title'; contains: string }
  | { do: 'request'; method: string; url: string; body?: string }
  | { do: 'header'; name: string; value: string }
  | { do: 'status'; is: number }
  | { do: 'json'; path: string; is?: string; contains?: string }
  | { do: 'body'; contains: string }
  | { do: 'notBody'; contains: string }
  | { do: 'faster'; ms: number }
  | { do: 'save'; path: string; as: string }
  | { do: 'looks'; name: string; full?: boolean; ignore?: string[] };

const API = new Set<BrowserAction['do']>(['request', 'header', 'status', 'json', 'body', 'notBody', 'faster', 'save']);

export interface PlannedStep {
  index: number;
  action: string;
  expected: string;
  actions: BrowserAction[];
  /** Cleans up: followed even after a step failed, and never decides the result. */
  always?: boolean;
}

export interface Healed {
  from: string;
  to: string;
}

/** Where approved pictures are kept. */
export interface Pictures {
  /** The approved picture, or null when nobody has approved one. */
  approved(name: string): Promise<Buffer | null>;
  /** The page still looks like it. */
  same(step: number, name: string): Promise<{ id: string }>;
  /** The page looks different, or has no approved picture yet: a person decides. */
  keep(step: number, name: string, png: Buffer, changed: number, areas: Area[]): Promise<{ id: string }>;
}

/** How a page compared with its approved picture. */
export interface Look {
  picture: string;
  name: string;
  state: 'new' | 'same' | 'changed';
  changed: number;
}

/** What a run knows besides the steps. */
export interface RunOptions {
  /** Values for {{variables}}. */
  variables?: Record<string, string>;
  /** Which of them must not show up in messages or pictures. */
  secrets?: string[];
  /** Look for a renamed button or field when the name in the step isn't there. */
  heal?: boolean;
  pictures?: Pictures;
  /** When the video began, to find a step in it. */
  since?: number;
  /** Hears where the test is while it runs. */
  watcher?: Watcher;
}

/** One case being followed. */
export class Session {
  readonly vars: Record<string, string>;
  readonly headers: Record<string, string> = {};
  answer: Answer | null = null;
  healed: Healed[] = [];
  looks: Look[] = [];
  /** The step being followed. */
  step = 0;
  /** Fields that hold a secret, covered in pictures. */
  readonly covered: Locator[] = [];
  readonly trail: Trail;
  private readonly hidden: string[];
  private readonly secretNames: string[];

  constructor(readonly page: Page, readonly baseUrl: string, readonly options: RunOptions = {}) {
    this.vars = { random: randomBytes(4).toString('hex'), ...options.variables };
    this.secretNames = options.secrets ?? [];
    this.hidden = this.secretNames.map((n) => this.vars[n]).filter((v) => v?.length >= 3).sort((a, b) => b.length - a.length);
    this.trail = new Trail(page, baseUrl, (m) => this.safe(m), this.covered, options.watcher);
  }

  private missing = (name: string): never => {
    throw new StepFailure(`{{${name}}} has no value yet`);
  };
  text = (raw: string) => put(raw, this.vars, this.missing);
  json = (raw: string) => putJson(raw, this.vars, this.missing);
  usesSecret = (raw: string) => this.secretNames.some((n) => new RegExp(`\\{\\{\\s*${n.replace(/[.-]/g, '\\$&')}\\s*\\}\\}`).test(raw));
  /** A message without the values nobody should read. */
  safe = (message: string) => this.hidden.reduce((m, v) => m.split(v).join('•••'), message);

  url(raw: string): URL {
    const url = new URL(this.text(raw), this.baseUrl.endsWith('/') ? this.baseUrl : `${this.baseUrl}/`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new StepFailure(`only http and https addresses can be opened, not ${url.protocol}`);
    return url;
  }

  last(): Answer {
    if (!this.answer) throw new StepFailure('no request was sent before this check');
    return this.answer;
  }
}

export interface StepOutcome {
  index: number;
  status: 'passed' | 'failed' | 'skipped';
  note?: string;
  ms?: number;
  /** What an API call answered. */
  info?: string;
  healed?: Healed[];
  looks?: Look[];
  /** What went wrong behind the page during the step. */
  problems?: Problem[];
  /** When it began, in ms from the start of the video. */
  at?: number;
}

export interface CaseOutcome {
  status: 'passed' | 'failed';
  message?: string;
  durationMs: number;
  steps: StepOutcome[];
}

/** How long one action may wait for the page, in ms. */
export const STEP_TIMEOUT = Number(process.env.RUNNER_STEP_TIMEOUT ?? 5000);

/** The largest picture Trace takes. */
const MAX_PICTURE = 5 * 1024 * 1024;

class StepFailure extends Error {}

/** The first visible match, trying how people name things on a page, most specific first. */
async function find(s: Session, raw: string, kinds: ('clickable' | 'field' | 'text')[]): Promise<Locator> {
  const page = s.page;
  const name = s.text(raw);
  const exact = { name, exact: true };
  const tries: Locator[] = [];
  for (const kind of kinds) {
    if (kind === 'clickable') {
      tries.push(
        page.getByRole('button', exact), page.getByRole('link', exact), page.getByRole('tab', exact),
        page.getByRole('menuitem', exact), page.getByRole('option', exact),
        page.getByRole('button', { name }), page.getByRole('link', { name }),
      );
    }
    if (kind === 'field') {
      tries.push(page.getByLabel(name, { exact: true }), page.getByPlaceholder(name, { exact: true }), page.getByLabel(name), page.getByPlaceholder(name), page.getByRole('textbox', { name }));
    }
    if (kind === 'text') tries.push(page.getByText(name, { exact: true }), page.getByText(name));
  }
  const deadline = Date.now() + STEP_TIMEOUT;
  for (;;) {
    for (const l of tries) {
      const n = await l.count();
      for (let i = 0; i < n; i++) if (await l.nth(i).isVisible()) return l.nth(i);
    }
    if (Date.now() > deadline) break;
    await page.waitForTimeout(150);
  }
  const again = s.options.heal ? await findRenamed(page, name, kinds) : null;
  if (again) {
    s.healed.push({ from: raw, to: again.name });
    return again.locator;
  }
  const what = kinds.includes('field') ? 'field' : kinds.includes('clickable') ? 'button, link or text' : 'text';
  throw new StepFailure(`no ${what} called "${name}" on the page`);
}

const CLICKABLE = 'button, a[href], [role=button], [role=link], [role=tab], [role=menuitem], [role=option], input[type=submit], input[type=button]';
const FIELD = 'input:not([type=hidden], [type=submit], [type=button]), select, textarea, [role=textbox], [contenteditable=true]';

/** The names people see on these elements: a label, a placeholder or the text itself; empty for one that is hidden. */
export const namesOf = (elements: any[]): string[] =>
  elements.map((e) => {
    const box = e.getBoundingClientRect();
    if (!box.width || !box.height || e.disabled) return '';
    const label = [...(e.labels ?? [])].map((l: any) => l.innerText).join(' ');
    const field = /^(?:INPUT|SELECT|TEXTAREA)$/.test(e.tagName);
    const own = field ? (/^(?:submit|button)$/.test(e.type) ? e.value : '') : e.innerText;
    const name = e.getAttribute('aria-label') || label || own || e.getAttribute('placeholder') || e.getAttribute('title') || '';
    return name.replace(/\s+/g, ' ').trim().slice(0, 200);
  });

/** The one button or field on the page whose name means the same. Plain text is never taken for a button. */
async function findRenamed(page: Page, name: string, kinds: string[]): Promise<{ locator: Locator; name: string } | null> {
  const all = page.locator(kinds.includes('field') ? FIELD : CLICKABLE);
  const names = await all.evaluateAll(namesOf);
  const i = sameThing(name, names);
  return i === null ? null : { locator: all.nth(i), name: names[i] };
}

const visibleText = (page: Page, text: string) =>
  page.getByText(text).filter({ visible: true }).first();

export async function act(s: Session, a: BrowserAction): Promise<void> {
  const page = s.page;
  const note: (kind: Parameters<Trail['note']>[1], target?: string, at?: Locator) => Promise<void> = (kind, target, at) => s.trail.note(s.step, kind, target, at);
  const touch = async (kind: 'click' | 'check', target: string, l: Locator, then: (l: Locator) => Promise<void>) => {
    await note(kind, s.text(target), l);
    return then(l);
  };
  switch (a.do) {
    case 'goto': {
      const url = s.url(a.url);
      const res = await page.goto(url.toString(), { waitUntil: 'load', timeout: STEP_TIMEOUT * 3 });
      await note('open');
      if (res && res.status() >= 400) throw new StepFailure(`${url.pathname} answered ${res.status()}`);
      return;
    }
    case 'click':
      return touch('click', a.target, await find(s, a.target, ['clickable', 'text']), (l) => l.click({ timeout: STEP_TIMEOUT }));
    case 'fill': {
      const field = await find(s, a.target, ['field']);
      if (s.usesSecret(a.value)) {
        s.covered.push(field);
        // Dots instead of letters, before it is typed: a video can't be covered afterwards.
        await field.evaluate((e: any) => e.style.setProperty('-webkit-text-security', 'disc', 'important'));
      }
      await note('fill', s.text(a.target), field);
      return field.fill(s.text(a.value), { timeout: STEP_TIMEOUT });
    }
    case 'select': {
      const field = await find(s, a.target, ['field']);
      const value = s.text(a.value);
      await note('select', s.text(a.target), field);
      try {
        await field.selectOption({ label: value }, { timeout: STEP_TIMEOUT });
      } catch {
        await field.selectOption(value, { timeout: STEP_TIMEOUT }).catch(() => {
          throw new StepFailure(`"${a.target}" has no option "${value}"`);
        });
      }
      return;
    }
    case 'check':
      return touch('check', a.target, await find(s, a.target, ['field', 'text']), (l) => l.check({ timeout: STEP_TIMEOUT }));
    case 'uncheck':
      return touch('check', a.target, await find(s, a.target, ['field', 'text']), (l) => l.uncheck({ timeout: STEP_TIMEOUT }));
    case 'press':
      await note('press', a.key);
      return page.keyboard.press(a.key);
    case 'wait':
      return page.waitForTimeout(Math.min(a.ms, 30_000));
    case 'see': {
      const text = s.text(a.text);
      try {
        await visibleText(page, text).waitFor({ state: 'visible', timeout: STEP_TIMEOUT });
      } catch {
        throw new StepFailure(`expected to see "${text}", but it isn't on the page`);
      }
      return note('see', text, visibleText(page, text));
    }
    case 'notSee': {
      const text = s.text(a.text);
      const deadline = Date.now() + STEP_TIMEOUT;
      while ((await page.getByText(text).filter({ visible: true }).count()) > 0) {
        if (Date.now() > deadline) throw new StepFailure(`expected not to see "${text}", but it is on the page`);
        await page.waitForTimeout(150);
      }
      return;
    }
    case 'url': {
      const part = s.text(a.contains);
      try {
        await page.waitForURL((u) => u.toString().includes(part), { timeout: STEP_TIMEOUT });
      } catch {
        throw new StepFailure(`expected the address to contain "${part}", but it is ${page.url()}`);
      }
      return;
    }
    case 'title': {
      const part = s.text(a.contains);
      const deadline = Date.now() + STEP_TIMEOUT;
      while (!(await page.title()).includes(part)) {
        if (Date.now() > deadline) throw new StepFailure(`expected the title to contain "${part}", but it is "${await page.title()}"`);
        await page.waitForTimeout(150);
      }
      return;
    }
    case 'header':
      s.headers[s.text(a.name)] = s.text(a.value);
      return;
    case 'request': {
      s.answer = null;
      // Shares the browser's cookies, so a signed-in page and the API are the same person.
      s.answer = await send(page.context().request, s.url(a.url), a.method, s.headers, a.body && s.json(a.body), STEP_TIMEOUT * 3).catch((e: Error) => {
        throw new StepFailure(e.message);
      });
      return;
    }
    case 'status': {
      const r = s.last();
      if (r.status !== a.is) throw new StepFailure(`expected status ${a.is}, but ${r.method} ${r.path} answered ${r.status}: ${short(r.text)}`);
      return;
    }
    case 'json': {
      const r = s.last();
      const path = s.text(a.path);
      if (r.json === undefined) throw new StepFailure(`expected JSON, but ${r.method} ${r.path} answered: ${short(r.text)}`);
      const value = at(r.json, path);
      if (value === undefined) throw new StepFailure(`the response has no "${path}": ${short(r.text)}`);
      if (a.is !== undefined && asText(value) !== s.text(a.is)) throw new StepFailure(`expected "${path}" to be "${s.text(a.is)}", but it is ${short(JSON.stringify(value))}`);
      if (a.contains !== undefined && !asText(value).includes(s.text(a.contains))) throw new StepFailure(`expected "${path}" to contain "${s.text(a.contains)}", but it is ${short(JSON.stringify(value))}`);
      return;
    }
    case 'body': {
      const r = s.last();
      if (!r.text.includes(s.text(a.contains))) throw new StepFailure(`expected the response to contain "${s.text(a.contains)}", but it is: ${short(r.text)}`);
      return;
    }
    case 'notBody': {
      const r = s.last();
      if (r.text.includes(s.text(a.contains))) throw new StepFailure(`expected the response not to contain "${s.text(a.contains)}", but it does`);
      return;
    }
    case 'faster': {
      const r = s.last();
      if (r.ms > a.ms) throw new StepFailure(`expected an answer within ${a.ms} ms, but ${r.method} ${r.path} took ${r.ms} ms`);
      return;
    }
    case 'save': {
      const r = s.last();
      const value = at(r.json, s.text(a.path));
      if (value === undefined || value === null) throw new StepFailure(`the response has no "${a.path}" to save: ${short(r.text)}`);
      s.vars[a.as] = asText(value);
      return;
    }
    case 'looks': {
      const store = s.options.pictures;
      if (!store) throw new StepFailure('pictures can only be compared in a run started by Trace');
      const name = s.safe(s.text(a.name));
      const ignored = (a.ignore ?? []).map((raw) => {
        const what = s.text(raw);
        return page.getByLabel(what).or(page.getByText(what)).or(page.getByTestId(what)).filter({ visible: true });
      });
      const png = await steadyPicture(page, a.full ?? false, [...s.covered, ...ignored], STEP_TIMEOUT);
      if (png.length > MAX_PICTURE) throw new StepFailure('the picture of this page is over 5 MB; compare the page without "full"');
      const approved = await store.approved(name);
      const difference = approved ? compare(approved, png) : null;
      if (difference?.same) {
        s.looks.push({ picture: (await store.same(s.step, name)).id, name, state: 'same', changed: 0 });
        return;
      }
      const { id } = await store.keep(s.step, name, png, difference?.changed ?? 0, difference?.areas ?? []);
      s.looks.push({ picture: id, name, state: difference ? 'changed' : 'new', changed: difference?.changed ?? 0 });
      return;
    }
    default:
      // Passing a step nobody followed would be worse than failing it.
      throw new StepFailure(`this runner can't do "${(a as { do: string }).do}"; update it`);
  }
}

/** "3%", "0.4%", or "under 0.1%". */
const share = (x: number) => (x < 0.001 ? 'under 0.1%' : `${Number((x * 100).toFixed(x < 0.1 ? 1 : 0))}%`);

const short = (text: string) => (text.length > 300 ? `${text.slice(0, 300)}…` : text || '(empty)');

/**
 * Follows a case's steps in order. The first failing step fails the case and the rest are
 * skipped, except those that clean up. A page that looks different fails the case too, but the steps go on: it still works. After every step on a page, `shot` gets a screenshot of it.
 */
export async function runCase(
  page: Page,
  baseUrl: string,
  steps: PlannedStep[],
  shot: (index: number, jpeg: Buffer) => Promise<void>,
  options: RunOptions = {},
): Promise<CaseOutcome> {
  const started = Date.now();
  const s = new Session(page, baseUrl, options);
  const heard = listen(page, baseUrl, s.safe);
  const out: StepOutcome[] = [];
  let failure: string | null = null;
  let stopped = false;
  for (const step of steps) {
    // What was never made has no id to clean up with.
    if (stopped && (!step.always || !hasValues(s, step.actions))) {
      out.push({ index: step.index, status: 'skipped' });
      continue;
    }
    const t = Date.now();
    s.healed = [];
    s.looks = [];
    s.step = step.index;
    const answers: string[] = [];
    const done = (status: 'passed' | 'failed', note?: string) => {
      const problems = heard.take();
      out.push({
        index: step.index, status, ms: Date.now() - t,
        ...(note ? { note } : {}),
        ...(answers.length ? { info: s.safe(answers.join('\n')) } : {}),
        ...(s.healed.length ? { healed: s.healed } : {}),
        ...(s.looks.length ? { looks: s.looks } : {}),
        ...(problems.length ? { problems } : {}),
        ...(options.since ? { at: Math.max(0, t - options.since) } : {}),
      });
    };
    try {
      for (const a of step.actions) {
        await act(s, a);
        if (a.do === 'request') answers.push(`${s.last().method} ${s.last().path} answered ${s.last().status} in ${s.last().ms} ms`);
      }
      const different = s.looks.filter((l) => l.state === 'changed').map((l) => `the page doesn't look like "${l.name}" any more: ${share(l.changed)} of it changed`);
      if (different.length) {
        await s.trail.note(step.index, 'stop', different.join('; '));
        failure ??= `Step ${step.index} (${step.action || step.expected}): ${different.join('; ')}`;
        done('failed', different.join('; '));
      } else done('passed');
    } catch (e) {
      const why = s.safe(e instanceof StepFailure ? e.message : (e as Error).message.split('\n')[0]);
      if (!step.always) {
        stopped = true;
        failure ??= `Step ${step.index} (${step.action || step.expected}): ${why}`;
      }
      if (step.actions.some((a) => !API.has(a.do))) await s.trail.note(step.index, 'stop', why);
      done('failed', why);
    }
    if (step.actions.every((a) => API.has(a.do))) continue; // there is nothing on the page to see
    await s.trail.note(step.index, 'arrive');
    try {
      await shot(step.index, await page.screenshot({ type: 'jpeg', quality: 70, mask: s.covered, maskColor: '#9aa1ab' }));
    } catch {
      // A missing screenshot never changes the result.
    }
  }
  return { status: failure ? 'failed' : 'passed', ...(failure ? { message: failure } : {}), durationMs: Date.now() - started, steps: out };
}

function hasValues(s: Session, actions: BrowserAction[]): boolean {
  const names = [...JSON.stringify(actions).matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map((m) => m[1]);
  return names.every((n) => Object.hasOwn(s.vars, n));
}

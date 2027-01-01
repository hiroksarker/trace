import { randomBytes } from 'node:crypto';
import type { Locator, Page } from 'playwright-core';
import { asText, at, put, putJson, send, type Answer } from './api.js';
import { sampleFile } from './files.js';
import { Trail, type Watcher } from './moves.js';
import { sameThing } from './names.js';
import { listen, type Problem } from './problems.js';
import { AskedForLogin, open } from './site-login.js';
import { blockedReason, installReachabilityGuard, type Routable } from './reachable.js';
import { compare, steadyPicture, type Area } from './visual.js';

/** The actions Trace sends; the same shapes as apps/api/src/browser/steps.ts. */
export type BrowserAction =
  | { do: 'goto'; url: string }
  | { do: 'click'; target: string; within?: string }
  | { do: 'doubleClick'; target: string; within?: string }
  | { do: 'rightClick'; target: string; within?: string }
  | { do: 'hover'; target: string; within?: string }
  | { do: 'fill'; target: string; value: string; within?: string }
  | { do: 'select'; target: string; value: string; within?: string }
  | { do: 'check'; target: string; within?: string }
  | { do: 'uncheck'; target: string; within?: string }
  | { do: 'upload'; target: string; file: string; content?: string }
  | { do: 'scroll'; target?: string }
  | { do: 'popup'; accept: boolean; answer?: string }
  | { do: 'screen'; width: number; height: number }
  | { do: 'press'; key: string }
  | { do: 'wait'; ms: number }
  | { do: 'see'; text: string; within?: string }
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
  /** What to say to the browser's own pop-ups, in the order they come. One nobody planned for is dismissed. */
  readonly popups: { accept: boolean; answer?: string }[] = [];
  private readonly hidden: string[];
  private readonly secretNames: string[];

  constructor(readonly page: Page, readonly baseUrl: string, readonly options: RunOptions = {}) {
    this.vars = { random: randomBytes(4).toString('hex'), ...options.variables };
    this.secretNames = options.secrets ?? [];
    this.hidden = this.secretNames.map((n) => this.vars[n]).filter((v) => v?.length >= 3).sort((a, b) => b.length - a.length);
    this.trail = new Trail(page, baseUrl, (m) => this.safe(m), this.covered, options.watcher);
    page.on('dialog', (d) => {
      const reply = this.popups.shift();
      void (reply?.accept ? d.accept(reply.answer) : d.dismiss()).catch(() => {});
    });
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

  /** Refuses an address a test of a public site has no business reaching (the machine itself, a private network). */
  reachable = async (url: URL): Promise<void> => {
    const reason = await blockedReason(url, this.baseUrl);
    if (reason) throw new StepFailure(reason);
  };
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
async function find(s: Session, raw: string, kinds: ('clickable' | 'field' | 'text')[], within?: string): Promise<Locator> {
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
  if (within !== undefined) return findWithin(s, name, tries, s.text(within), deadline);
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

const visibleOf = async (l: Locator): Promise<Locator[]> => {
  const out: Locator[] = [];
  for (const x of await l.all()) if (await x.isVisible().catch(() => false)) out.push(x);
  return out;
};

/** The one of several alike that shares a row, a card or a section with some text. */
async function findWithin(s: Session, name: string, tries: Locator[], near: string, deadline: number): Promise<Locator> {
  let there = false;
  for (;;) {
    const exact = await visibleOf(s.page.getByText(near, { exact: true }));
    const places = exact.length ? exact : await visibleOf(s.page.getByText(near));
    there ||= places.length > 0;
    for (const l of places.length ? tries : []) {
      const found = await visibleOf(l);
      const handles = await Promise.all(found.map((x) => x.elementHandle({ timeout: 500 }).catch(() => null)));
      for (const place of handles.some(Boolean) ? places : []) {
        const i = await place.evaluate(sharesPlace, handles, { timeout: 500 }).catch(() => -1);
        if (i >= 0) return found[i];
      }
    }
    if (Date.now() > deadline) break;
    await s.page.waitForTimeout(150);
  }
  throw new StepFailure(there ? `no "${name}" next to "${near}"` : `no "${near}" on the page to look for "${name}" in`);
}

/**
 * Which of the elements is in the same row, card or section as the text, or -1. Goes outwards from the text and
 * stops at the end of its row, or where it would reach the item beside it: that one's button is never taken.
 */
const sharesPlace = (text: any, targets: any[]): number => {
  const same = (x: any, y: any) => x !== y && x.tagName === y.tagName && x.className && x.className === y.className;
  const repeated = (e: any) => [...(e.parentElement?.children ?? [])].some((x: any) => same(x, e));
  /** Whether a box says more than what its buttons and fields are called, as an item of its own does. */
  const says = (box: any, target: any) => {
    const copy = box.cloneNode(true);
    copy.querySelectorAll('button, [role=button], label, select, textarea, script, style').forEach((x: any) => x.remove());
    return copy.textContent.replace(/\s+/g, '') !== '' && copy.textContent.trim() !== target.textContent.trim();
  };
  for (let a = text, from: any = null; a && a !== a.ownerDocument.body; from = a, a = a.parentElement) {
    const inside = targets.flatMap((t, i) => (t && a.contains(t) ? [i] : []));
    const whole = a.matches('tr, li, article, dialog, fieldset, [role=row], [role=listitem], [role=article], [role=dialog]');
    if (!inside.length) {
      if (whole) return -1;
      continue;
    }
    if (whole || repeated(a) || a.matches('section, form, [role=region]')) return inside[0];
    if (inside.length > 1) return -1;
    const target = targets[inside[0]];
    const beside = from && [...a.children].find((x: any) => x.contains(target));
    return beside && same(beside, from) && says(beside, target) ? -1 : inside[0];
  }
  return -1;
};

const CLICKABLE = 'button, a[href], [role=button], [role=link], [role=tab], [role=menuitem], [role=option], input[type=submit], input[type=button]';
const FIELD = 'input:not([type=hidden], [type=submit], [type=button]), select, textarea, [role=textbox], [contenteditable=true]';

/** The names people see on these elements: a label, a placeholder or the text itself; empty for one that is hidden. */
export const namesOf = (elements: any[]): string[] =>
  elements.map((e) => {
    const box = e.getBoundingClientRect();
    if (!box.width || !box.height || e.disabled) return '';
    const label = [...(e.labels ?? [])].map((l: any) => {
      if (e.tagName !== 'SELECT' || !l.contains(e)) return l.innerText;
      // A label around a list has the list's choices in its text.
      const copy = l.cloneNode(true);
      for (const s of copy.querySelectorAll('select')) s.remove();
      return copy.textContent;
    }).join(' ');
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

/** Gives a file to a field, or to the window that a button opens to choose one. */
async function upload(s: Session, target: string, path: string, content?: string): Promise<void> {
  const file = sampleFile(path, content);
  if (!file) throw new StepFailure(`can't make "${path}" to upload; use a picture (png, jpg), a pdf or a text file such as csv, json or txt`);
  const name = s.text(target);
  // The field itself is often hidden behind a nicer button.
  const input = s.page.getByLabel(name).and(s.page.locator('input[type=file]')).first();
  if (!(await input.count())) {
    const l = await find(s, target, ['clickable', 'field', 'text']);
    if (!(await input.count())) {
      await s.trail.note(s.step, 'upload', name, l);
      const [chooser] = await Promise.all([
        s.page.waitForEvent('filechooser', { timeout: STEP_TIMEOUT }).catch(() => {
          throw new StepFailure(`"${name}" didn't ask for a file`);
        }),
        l.click({ timeout: STEP_TIMEOUT }),
      ]);
      return chooser.setFiles(file);
    }
  }
  await s.trail.note(s.step, 'upload', name, input);
  return input.setInputFiles(file, { timeout: STEP_TIMEOUT });
}

export async function act(s: Session, a: BrowserAction): Promise<void> {
  const page = s.page;
  const note: (kind: Parameters<Trail['note']>[1], target?: string, at?: Locator) => Promise<void> = (kind, target, at) => s.trail.note(s.step, kind, target, at);
  const touch = async (kind: 'click' | 'check' | 'hover', target: string, l: Locator, then: (l: Locator) => Promise<void>) => {
    await note(kind, s.text(target), l);
    return then(l);
  };
  switch (a.do) {
    case 'goto': {
      const url = s.url(a.url);
      await s.reachable(url);
      const res = await open(page, url, STEP_TIMEOUT * 3).catch((e: Error) => {
        throw e instanceof AskedForLogin ? new StepFailure(e.message) : e;
      });
      await note('open');
      if (res && res.status() >= 400) throw new StepFailure(`${url.pathname} answered ${res.status()}`);
      return;
    }
    case 'click':
      return touch('click', a.target, await find(s, a.target, ['clickable', 'text'], a.within), (l) => l.click({ timeout: STEP_TIMEOUT }));
    case 'doubleClick':
      return touch('click', a.target, await find(s, a.target, ['clickable', 'text'], a.within), (l) => l.dblclick({ timeout: STEP_TIMEOUT }));
    case 'rightClick':
      return touch('click', a.target, await find(s, a.target, ['clickable', 'text'], a.within), (l) => l.click({ button: 'right', timeout: STEP_TIMEOUT }));
    case 'hover':
      return touch('hover', a.target, await find(s, a.target, ['clickable', 'text'], a.within), (l) => l.hover({ timeout: STEP_TIMEOUT }));
    case 'upload':
      return upload(s, a.target, s.text(a.file), a.content === undefined ? undefined : s.text(a.content));
    case 'scroll': {
      if (a.target !== undefined) {
        const l = await find(s, a.target, ['text', 'clickable', 'field']);
        return l.scrollIntoViewIfNeeded({ timeout: STEP_TIMEOUT });
      }
      // A page that loads more on the way gets a few turns.
      for (let i = 0, last = -1; i < 10; i++) {
        const height = await page.evaluate(() => {
          const d = (globalThis as any).document.scrollingElement;
          d.scrollTo(0, d.scrollHeight);
          return d.scrollHeight as number;
        });
        if (height === last) return;
        last = height;
        await page.waitForTimeout(400);
      }
      return;
    }
    case 'popup':
      s.popups.push({ accept: a.accept, ...(a.answer === undefined ? {} : { answer: s.text(a.answer) }) });
      return;
    case 'screen':
      return page.setViewportSize({ width: a.width, height: a.height });
    case 'fill': {
      const field = await find(s, a.target, ['field'], a.within);
      if (s.usesSecret(a.value)) {
        s.covered.push(field);
        // Dots instead of letters, before it is typed: a video can't be covered afterwards.
        await field.evaluate((e: any) => e.style.setProperty('-webkit-text-security', 'disc', 'important'));
      }
      await note('fill', s.text(a.target), field);
      return field.fill(s.text(a.value), { timeout: STEP_TIMEOUT });
    }
    case 'select': {
      const field = await find(s, a.target, ['field'], a.within);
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
      return touch('check', a.target, await find(s, a.target, ['field', 'text'], a.within), (l) => l.check({ timeout: STEP_TIMEOUT }));
    case 'uncheck':
      return touch('check', a.target, await find(s, a.target, ['field', 'text'], a.within), (l) => l.uncheck({ timeout: STEP_TIMEOUT }));
    case 'press':
      await note('press', a.key);
      return page.keyboard.press(a.key);
    case 'wait':
      return page.waitForTimeout(Math.min(a.ms, 30_000));
    case 'see': {
      const text = s.text(a.text);
      if (a.within !== undefined) return note('see', text, await find(s, a.text, ['text'], a.within));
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
      const target = s.url(a.url);
      await s.reachable(target);
      // Shares the browser's cookies, so a signed-in page and the API are the same person.
      s.answer = await send(page.context().request, target, a.method, s.headers, a.body && s.json(a.body), STEP_TIMEOUT * 3).catch((e: Error) => {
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
  // A public run can't reach the machine itself or a private network, even via a redirect or subresource.
  await installReachabilityGuard(page.context() as unknown as Routable, baseUrl);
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

import type { Locator, Page } from 'playwright-core';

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
  | { do: 'title'; contains: string };

export interface PlannedStep {
  index: number;
  action: string;
  expected: string;
  actions: BrowserAction[];
}

export interface StepOutcome {
  index: number;
  status: 'passed' | 'failed' | 'skipped';
  note?: string;
  ms?: number;
}

export interface CaseOutcome {
  status: 'passed' | 'failed';
  message?: string;
  durationMs: number;
  steps: StepOutcome[];
}

/** How long one action may wait for the page, in ms. */
export const STEP_TIMEOUT = Number(process.env.RUNNER_STEP_TIMEOUT ?? 5000);

class StepFailure extends Error {}

/** The first visible match, trying how people name things on a page, most specific first. */
async function find(page: Page, name: string, kinds: ('clickable' | 'field' | 'text')[]): Promise<Locator> {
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
  const what = kinds.includes('field') ? 'field' : kinds.includes('clickable') ? 'button, link or text' : 'text';
  throw new StepFailure(`no ${what} called "${name}" on the page`);
}

const visibleText = (page: Page, text: string) =>
  page.getByText(text).filter({ visible: true }).first();

export async function act(page: Page, a: BrowserAction, baseUrl: string): Promise<void> {
  switch (a.do) {
    case 'goto': {
      const url = new URL(a.url, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new StepFailure(`only http and https addresses can be opened, not ${url.protocol}`);
      const res = await page.goto(url.toString(), { waitUntil: 'load', timeout: STEP_TIMEOUT * 3 });
      if (res && res.status() >= 400) throw new StepFailure(`${url.pathname} answered ${res.status()}`);
      return;
    }
    case 'click':
      return (await find(page, a.target, ['clickable', 'text'])).click({ timeout: STEP_TIMEOUT });
    case 'fill':
      return (await find(page, a.target, ['field'])).fill(a.value, { timeout: STEP_TIMEOUT });
    case 'select': {
      const field = await find(page, a.target, ['field']);
      try {
        await field.selectOption({ label: a.value }, { timeout: STEP_TIMEOUT });
      } catch {
        await field.selectOption(a.value, { timeout: STEP_TIMEOUT }).catch(() => {
          throw new StepFailure(`"${a.target}" has no option "${a.value}"`);
        });
      }
      return;
    }
    case 'check':
      return (await find(page, a.target, ['field', 'text'])).check({ timeout: STEP_TIMEOUT });
    case 'uncheck':
      return (await find(page, a.target, ['field', 'text'])).uncheck({ timeout: STEP_TIMEOUT });
    case 'press':
      return page.keyboard.press(a.key);
    case 'wait':
      return page.waitForTimeout(Math.min(a.ms, 30_000));
    case 'see':
      try {
        await visibleText(page, a.text).waitFor({ state: 'visible', timeout: STEP_TIMEOUT });
      } catch {
        throw new StepFailure(`expected to see "${a.text}", but it isn't on the page`);
      }
      return;
    case 'notSee': {
      const deadline = Date.now() + STEP_TIMEOUT;
      while ((await page.getByText(a.text).filter({ visible: true }).count()) > 0) {
        if (Date.now() > deadline) throw new StepFailure(`expected not to see "${a.text}", but it is on the page`);
        await page.waitForTimeout(150);
      }
      return;
    }
    case 'url':
      try {
        await page.waitForURL((u) => u.toString().includes(a.contains), { timeout: STEP_TIMEOUT });
      } catch {
        throw new StepFailure(`expected the address to contain "${a.contains}", but it is ${page.url()}`);
      }
      return;
    case 'title': {
      const deadline = Date.now() + STEP_TIMEOUT;
      while (!(await page.title()).includes(a.contains)) {
        if (Date.now() > deadline) throw new StepFailure(`expected the title to contain "${a.contains}", but it is "${await page.title()}"`);
        await page.waitForTimeout(150);
      }
      return;
    }
  }
}

/**
 * Follows a case's steps in order. The first failing step fails the case and the rest are
 * skipped. After every step that ran, `shot` gets a screenshot of the page.
 */
export async function runCase(
  page: Page,
  baseUrl: string,
  steps: PlannedStep[],
  shot: (index: number, jpeg: Buffer) => Promise<void>,
): Promise<CaseOutcome> {
  const started = Date.now();
  const out: StepOutcome[] = [];
  let failure: string | null = null;
  for (const s of steps) {
    if (failure) {
      out.push({ index: s.index, status: 'skipped' });
      continue;
    }
    const t = Date.now();
    try {
      for (const a of s.actions) await act(page, a, baseUrl);
      out.push({ index: s.index, status: 'passed', ms: Date.now() - t });
    } catch (e) {
      const why = e instanceof StepFailure ? e.message : (e as Error).message.split('\n')[0];
      failure = `Step ${s.index} (${s.action || s.expected}): ${why}`;
      out.push({ index: s.index, status: 'failed', note: why, ms: Date.now() - t });
    }
    try {
      await shot(s.index, await page.screenshot({ type: 'jpeg', quality: 70 }));
    } catch {
      // A missing screenshot never changes the result.
    }
  }
  return { status: failure ? 'failed' : 'passed', ...(failure ? { message: failure } : {}), durationMs: Date.now() - started, steps: out };
}

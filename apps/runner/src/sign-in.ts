import type { Browser, BrowserContextOptions } from 'playwright-core';
import { runCase, type PlannedStep, type RunOptions } from './execute.js';

export interface First {
  caseRef: string;
  steps: PlannedStep[];
}

type State = Exclude<BrowserContextOptions['storageState'], string | undefined>;

/**
 * Signs in once for a run. What the browser was left with (cookies and stored values) starts every other test
 * of that run. It stays in this program's memory, for the last few runs.
 */
export class SignedIn {
  private readonly runs = new Map<string, Promise<State>>();

  /** Rejects when signing in didn't work: then it isn't tried again for each test, which could lock the account. */
  state(browser: Browser, run: string, baseUrl: string, first: First, options: RunOptions, viewport: { width: number; height: number }): Promise<State> {
    let kept = this.runs.get(run);
    if (!kept) {
      kept = this.signIn(browser, baseUrl, first, options, viewport);
      kept.catch(() => {});
      this.runs.set(run, kept);
      // Tests of a few runs can go on side by side.
      if (this.runs.size > 5) this.runs.delete(this.runs.keys().next().value!);
    }
    return kept;
  }

  private async signIn(browser: Browser, baseUrl: string, first: First, options: RunOptions, viewport: { width: number; height: number }): Promise<State> {
    const context = await browser.newContext({ viewport });
    try {
      const page = await context.newPage();
      const out = await runCase(page, baseUrl, first.steps, async () => {}, { variables: options.variables, secrets: options.secrets, heal: options.heal });
      if (out.status !== 'passed') throw new Error(`Signing in with ${first.caseRef} didn't work, so this test was not run. ${out.message}`);
      return await context.storageState({ indexedDB: true });
    } finally {
      await context.close();
    }
  }
}

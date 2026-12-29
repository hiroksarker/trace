import type { Browser, BrowserContextOptions } from 'playwright-core';
import { runCase, type PlannedStep, type RunOptions } from './execute.js';

export interface First {
  caseRef: string;
  steps: PlannedStep[];
}

type State = Exclude<BrowserContextOptions['storageState'], string | undefined>;

/**
 * Signs in once for a run. What the browser was left with (cookies and stored values) starts every other test
 * of that run. It stays in this program's memory and is gone with the next run.
 */
export class SignedIn {
  private run = '';
  private kept: Promise<State> | null = null;

  /** Rejects when signing in didn't work: then it isn't tried again for each test, which could lock the account. */
  state(browser: Browser, run: string, baseUrl: string, first: First, options: RunOptions, viewport: { width: number; height: number }): Promise<State> {
    if (this.run !== run || !this.kept) {
      this.run = run;
      this.kept = this.signIn(browser, baseUrl, first, options, viewport);
      this.kept.catch(() => {});
    }
    return this.kept;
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

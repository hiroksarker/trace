import type { Locator, Page } from 'playwright-core';

/**
 * What a test does and where, sent while it happens, so people can watch it on a map of the app's pages.
 * Nothing here may change a result: whatever goes wrong is left out of the map.
 */
export interface Move {
  /** Counts up within one test. */
  seq: number;
  step: number;
  kind: 'open' | 'click' | 'fill' | 'select' | 'check' | 'press' | 'hover' | 'upload' | 'see' | 'arrive' | 'stop';
  /** The page, such as /orders/:id. */
  page: string;
  /** What was touched or looked for, or why the test stopped. */
  target?: string;
  /** Where on the page, as parts of the window: x 0.5 is the middle, and y over 1 is further down. */
  box?: [x: number, y: number, width: number, height: number];
}

export interface Watcher {
  move(m: Move): void;
  /** Whether a page still has no picture. */
  wants(page: string): boolean;
  picture(page: string, jpeg: Buffer): void;
}

const ID = /^(?:\d+|[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{16,})$/i;

/** One name for pages that differ only by an id. What follows the ? may be private and is left out. */
export function pageName(raw: string, base: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const path = url.pathname.split('/').map((p) => (ID.test(p) ? ':id' : p)).join('/').replace(/(.)\/$/, '$1');
  return `${url.origin === new URL(base).origin ? '' : url.host}${path}`.slice(0, 300);
}

export class Trail {
  private seq = 0;
  private last = '';
  constructor(
    private readonly page: Page,
    private readonly base: string,
    private readonly safe: (s: string) => string,
    private readonly covered: Locator[],
    private readonly watcher?: Watcher,
  ) {}

  /** Call it before a click, while the page it happens on is still there. */
  async note(step: number, kind: Move['kind'], target?: string, at?: Locator): Promise<void> {
    if (!this.watcher) return;
    try {
      const raw = pageName(this.page.url(), this.base);
      if (!raw) return;
      const page = this.safe(raw);
      if (kind === 'arrive' && page === this.last) return;
      this.last = page;
      const box = at && (await at.evaluate(boxOf, undefined, { timeout: 500 }).catch(() => null));
      if (this.watcher.wants(page)) {
        // An app that draws its own pages changes the address first, and still shows the page before.
        if (kind === 'arrive') await this.page.waitForTimeout(250);
        const jpeg = await this.page.screenshot({ type: 'jpeg', quality: 60, scale: 'css', mask: this.covered, maskColor: '#9aa1ab', timeout: 3000 }).catch(() => null);
        if (jpeg) this.watcher.picture(page, jpeg);
      }
      this.watcher.move({ seq: this.seq++, step, kind, page, ...(target ? { target: this.safe(target).slice(0, 300) } : {}), ...(box ? { box } : {}) });
    } catch {
      // The test goes on without it.
    }
  }
}

const boxOf = (e: any): Move['box'] => {
  const w = e.ownerDocument.defaultView;
  const r = e.getBoundingClientRect();
  return [(r.x + w.scrollX) / w.innerWidth, (r.y + w.scrollY) / w.innerHeight, r.width / w.innerWidth, r.height / w.innerHeight];
};

/** Sends moves one batch after another, without the test waiting for them. */
export class Sender implements Watcher {
  private waiting: Move[] = [];
  private work: Promise<void> = Promise.resolve();
  private off = false;
  constructor(
    private readonly send: (moves: Move[]) => Promise<unknown>,
    private readonly sendPicture: (page: string, jpeg: Buffer) => Promise<unknown>,
    /** The pages of this run that have a picture. */
    private readonly pictured: Set<string>,
  ) {}

  private then(job: () => Promise<unknown>) {
    // An older Trace has no map. Then, or when it can't be reached, the test is still followed.
    this.work = this.work.then(() => (this.off ? undefined : job())).then(() => {}, () => void (this.off = true));
  }

  move(m: Move) {
    this.waiting.push(m);
    this.then(async () => {
      while (this.waiting.length) await this.send(this.waiting.splice(0, 50));
    });
  }

  wants(page: string) {
    return !this.off && !this.pictured.has(page);
  }

  picture(page: string, jpeg: Buffer) {
    this.pictured.add(page);
    this.then(() => this.sendPicture(page, jpeg));
  }

  /** Resolves when everything is sent. */
  done() {
    return this.work;
  }
}

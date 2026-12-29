import type { Page } from 'playwright-core';

/** Something that went wrong behind the page, which the failed step itself doesn't say. */
export interface Problem {
  /** script: an error the page didn't catch. console: one it wrote down. request: one that failed or answered 400 or more. */
  kind: 'script' | 'console' | 'request';
  text: string;
  /** What a request answered; none when it got no answer. */
  status?: number;
}

const MOST = 20;

/** The address without what may be private in it: the query, and a name and password. */
export const plainUrl = (raw: string, base: string): string => {
  try {
    const u = new URL(raw);
    return `${u.origin === new URL(base).origin ? '' : u.origin}${u.pathname}`;
  } catch {
    return raw.split('?')[0];
  }
};

/** Listens to a page. `take` gives what went wrong since the last time. */
export function listen(page: Page, base: string, safe: (s: string) => string) {
  let found: Problem[] = [];
  const add = (p: Problem) => {
    const text = safe(p.text).replace(/\s+/g, ' ').trim().slice(0, 500);
    if (text && found.length < MOST && !found.some((x) => x.text === text)) found.push({ ...p, text });
  };
  page.on('pageerror', (e) => add({ kind: 'script', text: String(e.message ?? e) }));
  page.on('console', (m) => {
    // The browser writes these for each failed request, without saying which; the request itself is listed.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) add({ kind: 'console', text: m.text() });
  });
  page.on('response', (r) => {
    if (r.status() < 400 || r.url().endsWith('/favicon.ico')) return;
    add({ kind: 'request', text: `${r.request().method()} ${plainUrl(r.url(), base)} answered ${r.status()}`, status: r.status() });
  });
  page.on('requestfailed', (r) => {
    const why = r.failure()?.errorText ?? 'no answer';
    // Left behind when the page moved on.
    if (why !== 'net::ERR_ABORTED') add({ kind: 'request', text: `${r.method()} ${plainUrl(r.url(), base)} got no answer: ${why}` });
  });
  return { take: () => found.splice(0) };
}

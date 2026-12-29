import type { Page } from 'playwright-core';
import { namesOf, STEP_TIMEOUT } from './execute.js';

/**
 * Walks through an app the way a new tester would: opens a page, notes what is on it, and follows its links.
 * It only ever opens addresses. It presses no button and sends no form, so it changes nothing in the app.
 */

export interface Field {
  name: string;
  type: string;
  required: boolean;
  options?: string[];
}
export interface Form {
  fields: Field[];
  submit: string | null;
}
export interface SeenPage {
  path: string;
  title: string;
  status: number;
  headings: string[];
  links: { text: string; path: string }[];
  buttons: string[];
  forms: Form[];
}
export interface Problem {
  path: string;
  kind: 'broken' | 'error' | 'request';
  message: string;
  /** The page that links to it. */
  from?: string;
}

/** Links that end the session or may change something. */
const LEAVE = /\b(?:log|sign)[\s_-]?(?:out|off)\b|\b(?:delete|remove|unsubscribe|deactivate|cancel|destroy|reset)\b/i;
const FILE = /\.(?:pdf|zip|csv|xlsx?|docx?|png|jpe?g|gif|svg|webp|mp4|mp3|dmg|exe|gz|xml|json|txt|ics)$/i;

/** One key for pages that differ only by an id, such as /orders/12 and /orders/13. */
export function shape(url: URL): string {
  const path = url.pathname
    .split('/')
    .map((p) => (/^\d+$/.test(p) || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(p) || /^[0-9a-f]{16,}$/i.test(p) ? ':id' : p))
    .join('/')
    .replace(/(.)\/$/, '$1');
  return `${path}?${[...new Set(url.searchParams.keys())].sort().join('&')}`;
}

/** Whether a link is worth following: the same app, a page rather than a file, and safe to open. */
export function follow(href: string, text: string, base: URL): URL | null {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (url.origin !== base.origin || FILE.test(url.pathname) || LEAVE.test(`${text} ${decodeSafe(url.pathname + url.search)}`)) return null;
  url.hash = '';
  return url;
}
const decodeSafe = (s: string) => {
  try {
    return decodeURIComponent(s).replace(/[/_-]/g, ' ');
  } catch {
    return s;
  }
};

const where = (u: URL) => u.pathname + u.search;

/** Runs in the page. */
const look = (root: any) => {
  const text = (e: any) => (e.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const seen = (e: any) => {
    const b = e.getBoundingClientRect();
    return b.width > 0 && b.height > 0;
  };
  const all = (q: string, of = root) => [...of.querySelectorAll(q)].filter(seen);
  return {
    headings: all('h1, h2, h3, [role=heading]').map(text).filter(Boolean).slice(0, 8) as string[],
    links: all('a[href]').map((a: any) => ({ text: text(a) || a.getAttribute('aria-label') || '', href: a.href as string })).slice(0, 200) as { text: string; href: string }[],
  };
};

async function read(page: Page, status: number, base: URL): Promise<SeenPage & { next: { url: URL; text: string }[] }> {
  const { headings, links } = await page.locator('body').evaluate(look);
  const buttons = page.locator('button, [role=button], input[type=submit], input[type=button]');
  const names = [...new Set(await buttons.evaluateAll(namesOf))].filter(Boolean).slice(0, 60);
  const forms: Form[] = [];
  const FIELD = 'input:not([type=hidden], [type=submit], [type=button], [type=reset], [type=image]), select, textarea';
  const formCount = Math.min(await page.locator('form').count(), 10);
  for (let i = 0; i < formCount; i++) {
    const form = page.locator('form').nth(i);
    const fields = form.locator(FIELD);
    const fieldNames = await fields.evaluateAll(namesOf);
    const about = await fields.evaluateAll((es: any[]) =>
      es.map((e) => ({
        type: (e.tagName === 'INPUT' ? e.type : e.tagName.toLowerCase()) as string,
        required: !!e.required || e.getAttribute('aria-required') === 'true',
        ...(e.tagName === 'SELECT' ? { options: [...e.options].map((o: any) => o.text.trim()).filter(Boolean).slice(0, 20) as string[] } : {}),
      })),
    );
    const submit = (await form.locator('button:not([type=button]):not([type=reset]), input[type=submit]').evaluateAll(namesOf)).find(Boolean) ?? null;
    const named = about.map((f, n) => ({ name: fieldNames[n], ...f })).filter((f) => f.name).slice(0, 40);
    if (named.length || submit) forms.push({ fields: named, submit });
  }
  const next = links.flatMap((l) => {
    const url = follow(l.href, l.text, base);
    return url ? [{ url, text: l.text }] : [];
  });
  return {
    path: where(new URL(page.url())), title: (await page.title()).slice(0, 200), status, headings, buttons: names, forms,
    links: next.filter((l) => l.text).map((l) => ({ text: l.text, path: where(l.url) })).slice(0, 80),
    next,
  };
}

export async function explore(page: Page, baseUrl: string, startPath: string, maxPages: number): Promise<{ pages: SeenPage[]; problems: Problem[] }> {
  const start = new URL(startPath, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  const queue: { url: URL; from?: string }[] = [{ url: start }];
  const known = new Set([shape(start)]);
  const pages: SeenPage[] = [];
  const problems: Problem[] = [];
  const note = (p: Problem) => {
    if (problems.length < 100 && !problems.some((x) => x.kind === p.kind && x.message === p.message && x.path === p.path)) problems.push(p);
  };
  let here = where(start);
  page.on('pageerror', (e) => note({ path: here, kind: 'error', message: e.message.split('\n')[0].slice(0, 500) }));
  page.on('response', (r) => {
    // The page itself is checked below; this is what it loads, such as an API call or a script.
    if (r.status() >= 400 && r.request().resourceType() !== 'document' && new URL(r.url()).pathname !== '/favicon.ico') {
      const url = new URL(r.url());
      note({ path: here, kind: 'request', message: `${r.request().method()} ${url.origin === start.origin ? url.pathname : url.origin + url.pathname} answered ${r.status()}`.slice(0, 500) });
    }
  });
  while (queue.length && pages.length < maxPages) {
    const { url, from } = queue.shift()!;
    here = where(url);
    try {
      const res = await page.goto(url.toString(), { waitUntil: 'load', timeout: STEP_TIMEOUT * 3 });
      const status = res?.status() ?? 200;
      if (status >= 400) {
        note({ path: here, kind: 'broken', message: `answered ${status}`, ...(from ? { from } : {}) });
        if (!pages.length && !queue.length) throw new Error(`the first page, ${here}, answered ${status}`);
        continue;
      }
      // Pages that draw themselves need a moment; ones that never go quiet don't get longer.
      await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
      // A page that sent us to another site isn't part of this app.
      const landed = new URL(page.url());
      if (landed.origin !== start.origin) {
        if (!pages.length) throw new Error(`${here} sent the browser to ${landed.origin}, which is another site`);
        continue;
      }
      const { next, ...seen } = await read(page, status, landed);
      if (pages.some((p) => shape(new URL(p.path, start)) === shape(landed))) continue;
      known.add(shape(landed));
      pages.push(seen);
      for (const n of next) {
        const key = shape(n.url);
        if (known.has(key)) continue;
        known.add(key);
        queue.push({ url: n.url, from: seen.path });
      }
    } catch (e) {
      const why = (e as Error).message.split('\n')[0].replace(/^page\.goto: /, '').slice(0, 500);
      if (!pages.length) throw new Error(why);
      note({ path: here, kind: 'broken', message: why, ...(from ? { from } : {}) });
    }
  }
  return { pages, problems };
}

import type { Page } from 'playwright-core';
import { namesOf, STEP_TIMEOUT } from './execute.js';
import { open } from './site-login.js';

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
/** Something to click or fill in. Boxes are x, y, width and height in the page's own pixels, from its top. */
export interface Thing {
  kind: 'link' | 'button' | 'field';
  name: string;
  box: number[];
  /** Where a link leads, when it is a page of this app. */
  to?: string;
  type?: string;
  required?: true;
  options?: string[];
  /** The button that sends its form. */
  submit?: true;
  /** Which one of the repeated rows it is in, from 0. */
  row?: number;
}
/** A part of a page a person would name: its menu, a form, a table, a list of things. */
export interface Section {
  kind: 'top' | 'menu' | 'side' | 'footer' | 'form' | 'search' | 'dialog' | 'table' | 'list' | 'content';
  name: string;
  box: number[];
  things: Thing[];
  rows?: number;
  columns?: string[];
}
export interface SeenPage {
  path: string;
  title: string;
  status: number;
  headings: string[];
  links: { text: string; path: string }[];
  buttons: string[];
  forms: Form[];
  sections: Section[];
  /** Width and height of its picture. */
  size: number[];
  /** The page and the link that led here. */
  from?: string;
  by?: string;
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

const CONTROLS = 'a[href], button, [role=button], input:not([type=hidden]), select, textarea';
/** A picture of a very long page stops here. */
const TALLEST = 4000;

/** Runs in the page: names its parts, and puts each control in the one it belongs to. */
const survey = (body: any, controls: string) => {
  const view = body.ownerDocument.defaultView;
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const boxOf = (e: any): number[] => {
    const b = e.getBoundingClientRect();
    return [b.x + view.scrollX, b.y + view.scrollY, b.width, b.height];
  };
  const around = (boxes: number[][]) => {
    const x = Math.min(...boxes.map((b) => b[0]));
    const y = Math.min(...boxes.map((b) => b[1]));
    return [x, y, Math.max(...boxes.map((b) => b[0] + b[2])) - x, Math.max(...boxes.map((b) => b[1] + b[3])) - y];
  };
  const shown = (e: any) => {
    const b = e.getBoundingClientRect();
    return b.width > 1 && b.height > 1 && view.getComputedStyle(e).visibility !== 'hidden';
  };
  const FIELDS = 'input:not([type=hidden], [type=submit], [type=button], [type=reset], [type=image]), select, textarea';
  const LAND = 'header, [role=banner], nav, [role=navigation], aside, [role=complementary], footer, [role=contentinfo]';
  const land = (e: any): any => {
    let found = null;
    for (let at = e; at && at !== body; at = at.parentElement) {
      // The heading of an article or a form is not the top of the page.
      if (at.matches(LAND) && !(at.matches('header, footer') && at.parentElement?.closest('article, section, form, dialog'))) found = at;
    }
    return found;
  };
  const headings = [...body.querySelectorAll('h1, h2, h3, h4, [role=heading]')].filter((h: any) => shown(h) && clean(h.innerText) && !land(h));
  /** The last heading before something. */
  const above = (e: any) => headings.filter((h: any) => e.compareDocumentPosition(h) & 2).pop();
  const called = (e: any) => {
    const by = e.getAttribute('aria-labelledby');
    return clean(e.getAttribute('aria-label')) || clean(by && body.ownerDocument.getElementById(by.split(' ')[0])?.innerText);
  };
  /** The parent of rows that look alike and can each be used, and which row this is in. */
  const list = (e: any): { of: any; rows: any[]; row: number } | null => {
    for (let at = e; at.parentElement && at !== body && !at.matches('main, form, section, article > *'); at = at.parentElement) {
      if (at === e && !(at.tagName === 'A' && at.children.length > 1)) continue;
      const rows = [...at.parentElement.children].filter((c: any) => c.tagName === at.tagName && c.className === at.className && shown(c) && (c.matches(controls) || c.querySelector(controls)));
      if (rows.length > 1 && rows.includes(at)) return { of: at.parentElement, rows, row: rows.indexOf(at) };
    }
    return null;
  };
  const found = new Map<any, { kind: string; name: string; boxes: number[][]; things: any[]; rows?: number; columns?: string[]; heading?: any }>();
  const into = (key: any, kind: string, name: () => string, box: () => number[][], more: () => object = () => ({})) => {
    if (!found.has(key)) found.set(key, { kind, name: name(), boxes: box(), things: [], ...more() });
    return found.get(key)!;
  };
  const named = (e: any) => called(e) || clean(above(e)?.innerText);
  const LANDS: [string, string][] = [['nav, [role=navigation]', 'menu'], ['header, [role=banner]', 'top'], ['footer, [role=contentinfo]', 'footer'], ['aside, [role=complementary]', 'side']];
  const tableOf = (t: any) => into(t, 'table', () => clean(t.querySelector('caption')?.innerText) || named(t), () => [boxOf(t)], () => {
    const head = [...t.querySelectorAll('thead th, [role=columnheader]')];
    const columns = (head.length ? head : [...(t.querySelector('tr')?.querySelectorAll('th') ?? [])]).map((h: any) => clean(h.innerText)).filter(Boolean).slice(0, 20);
    const rows = [...t.querySelectorAll('tr, [role=row]')].filter((r: any) => shown(r) && !r.querySelector('th, [role=columnheader]')).length;
    return { rows, columns };
  });
  for (const t of body.querySelectorAll('table, [role=table], [role=grid]')) if (shown(t) && !land(t)) tableOf(t);
  const all: any[] = [...body.querySelectorAll(controls)];
  all.forEach((e, i) => {
    // A tick box is often drawn by its label, and hidden itself.
    const seen = shown(e) ? e : [...(e.labels ?? [])].find(shown);
    if (!seen || e.disabled) return;
    const part = land(e);
    const form = e.closest('form, [role=form], [role=search]');
    const dialog = e.closest('dialog, [role=dialog], [role=alertdialog]');
    const table = e.closest('table, [role=table], [role=grid]');
    const fields = form?.querySelectorAll(FIELDS).length ?? 0;
    const row = part || table || fields ? null : list(e);
    const h = above(e);
    const search = form && (form.matches('[role=search]') || form.querySelector('input[type=search]'));
    const to = search && fields <= 2 ? into(form, 'search', () => called(form), () => [boxOf(form)])
      : part && !fields ? into(part, LANDS.find(([q]) => part.matches(q))![1], () => called(part), () => [boxOf(part)])
      : form && fields ? into(form, 'form', () => called(form) || clean(form.querySelector('legend, h1, h2, h3, h4')?.innerText) || clean(above(form)?.innerText), () => [boxOf(form)])
      : dialog ? into(dialog, 'dialog', () => called(dialog) || clean(dialog.querySelector('h1, h2, h3, h4')?.innerText), () => [boxOf(dialog)])
      : table ? tableOf(table)
      : row ? into(row.of, 'list', () => named(e), () => row.rows.map(boxOf), () => ({ rows: row.rows.length }))
      : form ? into(form, 'form', () => named(form), () => [boxOf(form)])
      : into(h ?? body, 'content', () => clean(h?.innerText), () => (h ? [boxOf(h)] : []), () => ({ heading: h }));
    if (to.kind === 'content') to.boxes.push(boxOf(seen));
    const inTable = table && !row ? [...table.querySelectorAll('tbody tr, [role=row]')].filter((r: any) => !r.querySelector('th, [role=columnheader]')).findIndex((r: any) => r.contains(e)) : -1;
    const field = e.matches(FIELDS);
    to.things.push({
      at: i, box: boxOf(seen).map(Math.round),
      kind: field ? 'field' : e.tagName === 'A' ? 'link' : 'button',
      ...(e.tagName === 'A' ? { href: e.href } : {}),
      ...(field ? { type: e.tagName === 'INPUT' ? e.type : e.tagName.toLowerCase() } : {}),
      ...(field && (e.required || e.getAttribute('aria-required') === 'true') ? { required: true } : {}),
      ...(e.tagName === 'SELECT' ? { options: [...e.options].map((o: any) => clean(o.text)).filter(Boolean).slice(0, 20) } : {}),
      ...(!field && form && (e.type === 'submit' || e.type === 'image') ? { submit: true } : {}),
      ...(row ? { row: row.row } : inTable >= 0 ? { row: inTable } : {}),
    });
  });
  // A heading over text that nothing can be done with is still a part of the page.
  for (const h of headings as any[]) {
    if (h.tagName === 'H1' || found.has(h) || [...found].some(([e, s]) => (e.contains?.(h) && s.kind !== 'content') || s.name === clean(h.innerText))) continue;
    const next = h.nextElementSibling;
    into(h, 'content', () => clean(h.innerText), () => [boxOf(h), ...(next && shown(next) ? [boxOf(next)] : [])]);
  }
  return {
    total: all.length,
    size: [body.ownerDocument.documentElement.clientWidth, Math.max(body.scrollHeight, body.ownerDocument.documentElement.scrollHeight)] as number[],
    sections: [...found.values()].map(({ heading: _, boxes, ...s }) => ({ ...s, box: around(boxes).map(Math.round) }))
      .sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]).slice(0, 30) as (Omit<Section, 'things'> & { things: (Thing & { at: number; href?: string })[] })[],
  };
};

/** Pages that load more as they are read are read to the end first, up to a point. */
const scrollThrough = (page: Page) =>
  page.locator('body').evaluate(async (b: any, tallest: number) => {
    const view = b.ownerDocument.defaultView;
    for (let y = 0; y < Math.min(b.scrollHeight, tallest); y += 700) {
      view.scrollTo(0, y);
      await new Promise((r) => view.setTimeout(r, 60));
    }
    view.scrollTo(0, 0);
  }, TALLEST).catch(() => {});

async function sectionsOf(page: Page, base: URL): Promise<{ sections: Section[]; size: number[] }> {
  const { total, size, sections } = await page.locator('body').evaluate(survey, CONTROLS);
  // The names are those a step finds them by. A page that changed in between has other controls now.
  const names = await page.locator(CONTROLS).evaluateAll(namesOf);
  if (names.length !== total) return { sections: [], size: [size[0], Math.min(size[1], TALLEST)] };
  return {
    size: [size[0], Math.min(size[1], TALLEST)],
    sections: sections.map(({ things, ...s }) => ({
      ...s,
      things: things.flatMap(({ at, href, ...t }) => {
        const to = href ? follow(href, names[at], base) : null;
        return names[at] ? [{ ...t, name: names[at].slice(0, 200), ...(to ? { to: where(to) } : {}) }] : [];
      }).slice(0, 60),
    })),
  };
}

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
    ...(await sectionsOf(page, base)),
    path: where(new URL(page.url())), title: (await page.title()).slice(0, 200), status, headings, buttons: names, forms,
    links: next.filter((l) => l.text).map((l) => ({ text: l.text, path: where(l.url) })).slice(0, 80),
    next,
  };
}

/** Pages the app lists for search engines. Their addresses often name the live site, so only the paths count. */
async function sitemap(page: Page, start: URL): Promise<URL[]> {
  const res = await page.request.get(new URL('/sitemap.xml', start).toString(), { timeout: 5000 }).catch(() => null);
  if (!res?.ok()) return [];
  const xml = await res.text().catch(() => '');
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].slice(0, 200).flatMap((m) => {
    try {
      const url = new URL(m[1].replace(/&amp;/g, '&'));
      const here = follow(url.pathname + url.search, '', start);
      return here ? [here] : [];
    } catch {
      return [];
    }
  });
}

interface Way { url: URL; from?: string; by?: string }
/** Pages of one kind, such as posts of a blog. After a few of them the others wait until the rest of the app was seen. */
const ENOUGH = 3;
const folder = (u: URL) => u.pathname.replace(/\/$/, '').split('/').slice(0, -1).join('/');

export async function explore(
  page: Page, baseUrl: string, startPath: string, maxPages: number,
  /** Told of each page as it is seen, with a picture of the whole of it. */
  onPage: (seen: SeenPage, jpeg: Buffer | null) => Promise<void> = async () => {},
): Promise<{ pages: SeenPage[]; problems: Problem[]; left: number }> {
  let start = new URL(startPath, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  const queue: Way[] = [{ url: start }];
  const known = new Set([shape(start)]);
  const seenIn = new Map<string, number>();
  const pages: SeenPage[] = [];
  const problems: Problem[] = [];
  const add = (way: Way) => {
    const key = shape(way.url);
    if (known.has(key)) return;
    known.add(key);
    queue.push(way);
  };
  const fresh = () => queue.findIndex((w) => !folder(w.url) || (seenIn.get(folder(w.url)) ?? 0) < ENOUGH);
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
  let listed = false;
  while (pages.length < maxPages) {
    if (fresh() < 0 && !listed && pages.length) {
      listed = true;
      for (const url of await sitemap(page, start)) add({ url });
    }
    if (!queue.length) break;
    const { url, from, by } = queue.splice(Math.max(fresh(), 0), 1)[0];
    here = where(url);
    try {
      const res = await open(page, url, STEP_TIMEOUT * 3);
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
      // One that goes from http to https is the same app.
      if (!pages.length && start.protocol === 'http:' && landed.protocol === 'https:' && landed.hostname === start.hostname) start = landed;
      if (landed.origin !== start.origin) {
        if (!pages.length) throw new Error(`${here} sent the browser to ${landed.origin}, which is another site`);
        continue;
      }
      if (pages.some((p) => shape(new URL(p.path, start)) === shape(landed))) continue;
      await scrollThrough(page);
      const { next: links, ...rest } = await read(page, status, landed);
      const seen: SeenPage = { ...rest, ...(from ? { from } : {}), ...(by ? { by: by.slice(0, 200) } : {}) };
      known.add(shape(landed));
      seenIn.set(folder(landed), (seenIn.get(folder(landed)) ?? 0) + 1);
      pages.push(seen);
      const jpeg = await page.screenshot({
        type: 'jpeg', quality: 55, scale: 'css', fullPage: true, animations: 'disabled', timeout: STEP_TIMEOUT, clip: { x: 0, y: 0, width: seen.size[0], height: Math.max(1, seen.size[1]) },
      }).catch(() => null);
      await onPage(seen, jpeg);
      for (const n of links) add({ url: n.url, from: seen.path, by: n.text });
    } catch (e) {
      const why = (e as Error).message.split('\n')[0].replace(/^page\.goto: /, '').slice(0, 500);
      if (!pages.length) throw new Error(why);
      note({ path: here, kind: 'broken', message: why, ...(from ? { from } : {}) });
    }
  }
  return { pages, problems, left: queue.length };
}

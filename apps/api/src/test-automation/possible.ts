import { planCase } from '../browser/steps.js';
import type { SeenPage } from './drafts.js';

/** Which tests are possible in each part of each page a runner saw, and in the ways through them. No AI is needed for these. */

export type Section = SeenPage['sections'][number];
export type Thing = Section['things'][number];
/** Works: does what it is for. Refused: turns down what it should. Moves: a link leads on. Looks: the page itself. Flow: over several pages. */
export type Kind = 'works' | 'refused' | 'moves' | 'looks' | 'flow';

export interface Draft {
  title: string;
  why: string;
  steps: { action: string; expected: string }[];
  page: string | null;
  /** Its place in the page's sections; null for the page as a whole. */
  section: number | null;
  kind: Kind;
  /** 1 is the most important. */
  priority: 1 | 2 | 3;
  /** False when a person has to say what the page should show at the end: the runner never pressed the button. */
  ready: boolean;
}

export const MAX_DRAFTS = 200;
const MAX_FLOWS = 8;

/** Text in the quotes a step can hold; null when it has quotes of both kinds. */
export const quoted = (s: string): string | null => (!s.includes('"') ? `"${s}"` : !s.includes("'") ? `'${s}'` : null);
/**
 * What to call each page: its title without the name of the site, which the titles share. An app that has one title
 * for all of its pages is known by their headings.
 */
export function pageNames(pages: SeenPage[]): Map<SeenPage, string> {
  const parts = pages.map((p) => p.title.split(/\s+[-|·–—:]\s+/).map((t) => t.trim()).filter(Boolean));
  const shared = (t: string) => pages.length > 1 && parts.every((x) => x.length > 1 ? x.includes(t) : true);
  const own = parts.map((x) => (x.length > 1 ? x.filter((t) => !shared(t)) : x).join(' - '));
  return new Map(pages.map((p, i) => [p, (own[i] && own.filter((t) => t === own[i]).length === 1 ? own[i] : '') || p.headings[0] || p.title || p.path]));
}
/** A link's name without a count that changes: "Cart (2)" is "Cart". A runner finds the link by either. */
const steady = (s: string) => s.replace(/(?:\s+\d+\+?|\s*[([]\d+\+?[)\]])$/, '').trim() || s;
/** The same, unless that would make it one of several: "Post 1" beside "Post 2" stays "Post 1". */
const linkName = (name: string, p: SeenPage) => {
  const short = steady(name);
  return sectionsOf(p).some((s) => s.things.some((t) => t.name !== name && steady(t.name) === short)) ? name : short;
};
const onlyPath = (p: string) => p.split('?')[0];
const same = (a: string, b: string) => a.toLowerCase().replace(/\s+/g, ' ').trim() === b.toLowerCase().replace(/\s+/g, ' ').trim();

/** Buttons that end the visit or may throw something away. */
const HARM = /\b(?:log|sign)[\s_-]?(?:out|off)\b|\b(?:delete|remove|unsubscribe|deactivate|cancel|destroy|reset|clear)\b/i;
/** Buttons a person presses on the way to something, such as "Add to cart". */
const TAKE = /^(?:add|choose|select|buy|book|reserve|pick)\b/i;
const PLACE: Record<Section['kind'], string> = {
  top: 'top bar', menu: 'menu', side: 'side panel', footer: 'footer', form: 'form', search: 'search', dialog: 'pop-up', table: 'table', list: 'list', content: 'page',
};

/** The parts of a page. A runner from before parts were noted still told of the forms, links and buttons. */
export function sectionsOf(p: SeenPage): Section[] {
  if (p.sections.length) return p.sections;
  const name = p.headings[0] || p.title || p.path;
  const forms = p.forms.map((f): Section => ({
    kind: 'form', name, box: [], things: [
      ...f.fields.map((x): Thing => ({ kind: 'field', box: [], name: x.name, type: x.type, ...(x.required ? { required: true } : {}), ...(x.options ? { options: x.options } : {}) })),
      ...(f.submit ? [{ kind: 'button' as const, box: [], name: f.submit, submit: true as const }] : []),
    ],
  }));
  const sent = new Set(p.forms.map((f) => f.submit));
  const rest: Thing[] = [...p.links.map((l): Thing => ({ kind: 'link', box: [], name: l.text, to: l.path })), ...p.buttons.filter((b) => !sent.has(b)).map((b): Thing => ({ kind: 'button', box: [], name: b }))];
  return [...forms, ...(rest.length ? [{ kind: 'content' as const, name, box: [], things: rest }] : [])];
}

/** For each part of each page, the page that already had the same one, such as a menu that is on every page. */
export function repeated(pages: SeenPage[]): (string | null)[][] {
  const first = new Map<string, string>();
  return pages.map((p) => sectionsOf(p).map((s) => {
    if (!s.things.length || s.kind === 'content' || s.kind === 'list' || s.kind === 'table') return null;
    const key = `${s.kind} ${s.things.map((t) => `${t.kind}:${steady(t.name)}`).sort().join('|')}`;
    const had = first.get(key);
    if (had === undefined) first.set(key, p.path);
    return had === undefined || had === p.path ? null : had;
  }));
}

const isSignIn = (fields: Thing[]) => fields.filter((x) => x.type === 'password').length === 1 && fields.length <= 4;

/** A step that fills in a field with something harmless; null for one that can't be. */
function fill(f: Thing): string | null {
  const name = quoted(f.name);
  if (!name) return null;
  switch (f.type) {
    case 'checkbox': return `Tick ${name}`;
    case 'radio': return `Click ${name}`;
    case 'select': {
      // The first choice is often "Choose one".
      const choice = quoted(f.options?.[1] ?? f.options?.[0] ?? '');
      return choice && choice.length > 2 ? `Select ${choice} from ${name}` : null;
    }
    case 'file': return `Upload "sample.pdf" to ${name}`;
    case 'range': case 'color': return null;
  }
  const value: Record<string, string> = {
    email: 'ann@example.com', tel: '+15550100', number: '1', date: '2030-01-15', 'datetime-local': '2030-01-15T10:00', time: '10:00', month: '2030-01', week: '2030-W03', url: 'https://example.com', password: '{{password}}',
  };
  return `Type "${value[f.type ?? ''] ?? (/e-?mail/i.test(f.name) ? 'ann@example.com' : 'Test')}" into ${name}`;
}

type Step = readonly [string, string];

export function possibleTests(pages: SeenPage[]): Draft[] {
  const out: Draft[] = [];
  const byPath = new Map(pages.map((p) => [onlyPath(p.path), p]));
  const again = repeated(pages);
  const names = pageNames(pages);
  const linked = new Set<string>();
  const usable = pages.filter((p) => !p.path.includes('"'));

  for (const p of usable) {
    const go = `Go to "${p.path}"`;
    const called = names.get(p)!;
    const sections = sectionsOf(p);
    const add = (section: number | null, kind: Kind, priority: 1 | 2 | 3, title: string, why: string, steps: (Step | null)[], ready = true) => {
      const named = title.slice(0, 300);
      if (out.length >= MAX_DRAFTS || steps.includes(null) || out.some((d) => d.title === named)) return;
      out.push({ title: named, why, steps: (steps as Step[]).map(([action, expected]) => ({ action, expected })), page: p.path, section, kind, priority, ready });
    };
    const heading = quoted(p.headings[0] ?? '');
    const seeIt = p.headings[0] && heading ? `See ${heading}` : p.title && quoted(p.title) ? `Title contains ${quoted(p.title)}` : `URL contains "${onlyPath(p.path)}"`;
    const parts = sections.filter((s) => s.kind === 'content' && s.name && s.name !== p.headings[0] && quoted(s.name)).slice(0, 4).map((s) => `see ${quoted(s.name)}`);
    add(null, 'looks', 2, `The ${called} page opens`, `The page at ${p.path}`, [[go, [seeIt, ...parts].join('; ')]]);
    add(null, 'looks', 3, `The ${called} page works on a phone`, 'Menus and wide parts are often lost on a small screen', [['Use a phone screen', ''], [go, seeIt]]);
    if (quoted(called)) add(null, 'looks', 3, `The ${called} page looks the way it should`, 'Compared with a picture you approve, so a change of layout is noticed', [[go, `Page looks like ${quoted(called)}`]]);

    sections.forEach((s, i) => {
      if (again[pages.indexOf(p)][i]) return;
      const place = s.name || `${PLACE[s.kind]} of the ${called} page`;
      const fields = s.things.filter((t) => t.kind === 'field');
      // In rows that look alike the first one stands for all.
      const top = s.things.filter((t) => !t.row);
      const submit = s.things.find((t) => t.submit) ?? (s.kind === 'form' ? s.things.find((t) => t.kind === 'button') : undefined);
      const send = submit && quoted(submit.name);

      if ((s.kind === 'form' || s.kind === 'search' || s.kind === 'dialog') && send && isSignIn(fields)) {
        const user = fields.find((x) => x.type !== 'password' && !['checkbox', 'radio', 'select'].includes(x.type ?? ''));
        const [u, w] = [user && quoted(user.name), quoted(fields.find((x) => x.type === 'password')!.name)];
        if (u && w) {
          add(i, 'works', 1, 'Sign in with the right password', `The sign-in form on ${p.path}. Set user and password in the environment.`, [
            [go, `See ${send}`], [`Type "{{user}}" into ${u}`, ''], [`Type "{{password}}" into ${w}`, ''], [`Click ${send}`, `Not see ${w}`],
          ]);
          add(i, 'refused', 1, 'Sign in is refused with a wrong password', `The sign-in form on ${p.path}`, [
            [go, ''], [`Type "nobody@example.com" into ${u}`, ''], [`Type "not-the-password" into ${w}`, ''], [`Click ${send}`, `See ${w}`],
          ]);
        }
      } else if (s.kind === 'search') {
        const box = fields.find((f) => !['checkbox', 'radio', 'select'].includes(f.type ?? ''));
        const name = box && quoted(box.name);
        if (name) {
          add(i, 'works', 1, `Search on the ${called} page finds what is there`, 'Change the word to something your app has', [[go, ''], [`Type "test" into ${name}, then press Enter`, '']], false);
          add(i, 'refused', 3, `Search on the ${called} page says when nothing is found`, 'People should learn that there is nothing, not see an empty page', [[go, ''], [`Type "zzqxv" into ${name}, then press Enter`, '']], false);
        }
      } else if (s.kind === 'form' && send) {
        const filled = fields.map((f) => [f, fill(f)] as const);
        const all = (without?: Thing, instead?: Step) => [
          [go, ''] as Step, ...filled.flatMap(([f, step]): Step[] => (f === without ? (instead ? [instead] : []) : step ? [[step, '']] : [])),
        ];
        const stays: Step = [`Click ${send}`, `URL contains "${onlyPath(p.path)}"; see ${send}`];
        const need = fields.filter((x) => x.required);
        // A list always has a choice, so leaving it alone proves nothing.
        const blank = need.filter((x) => x.type !== 'select' && x.type !== 'radio');
        add(i, 'works', HARM.test(submit!.name) ? 3 : 1, fields.length ? `${submit!.name} on ${place} with everything filled in` : `${submit!.name} on ${place}`,
          HARM.test(submit!.name) ? 'This may remove something: run it where that does no harm' : 'What this form is for', [...all(), [`Click ${send}`, '']], false);
        if (blank.length) add(i, 'refused', 2, `${submit!.name} on ${place} needs its required fields`, `${blank.map((x) => x.name).slice(0, 5).join(', ')} can't be left empty`, [[go, ''], stays]);
        if (need.length > 1) for (const f of blank.slice(0, 4)) add(i, 'refused', 2, `${submit!.name} on ${place} is refused without ${f.name}`, 'Everything else is filled in', [...all(f), stays]);
        for (const f of fields.filter((x) => x.type === 'email' && quoted(x.name)).slice(0, 1)) {
          add(i, 'refused', 2, `${submit!.name} on ${place} is refused with a wrong ${f.name}`, 'An address without an @ is not an address', [...all(f, [`Type "not-an-address" into ${quoted(f.name)}`, '']), stays]);
        }
      } else {
        if (s.kind === 'table' && s.columns?.length) {
          const see = s.columns.map(quoted).filter(Boolean).slice(0, 8).map((c) => `see ${c}`).join('; ');
          if (see) add(i, 'looks', 2, `The ${s.name || called} table shows its columns`, `${s.rows ?? 0} rows when it was looked at`, [[go, see.replace(/^s/, 'S')]]);
        }
        const loose = s.kind === 'content' || s.kind === 'dialog' ? fields.filter((f) => f.type !== 'select') : [];
        const typed = loose.flatMap((f): Step[] => (fill(f) ? [[fill(f)!, '']] : []));
        for (const f of fields.filter((x) => x.type === 'select' && !x.row).slice(0, 3)) {
          add(i, 'works', 2, `Choosing ${f.options?.[1] ?? 'something'} in ${f.name} on ${place}`, 'A list that changes what the page shows', [[go, ''], fill(f) ? [fill(f)!, ''] : null], false);
        }
        for (const b of top.filter((t) => t.kind === 'button').slice(0, 4)) {
          const harm = HARM.test(b.name);
          add(i, 'works', harm ? 3 : s.kind === 'list' || s.kind === 'table' || s.kind === 'content' ? 1 : 2, `${b.name} on ${place}`,
            harm ? 'This may remove something: run it where that does no harm' : (s.rows ?? 0) > 1 && b.row === 0 ? `The first of ${s.rows} that look alike` : 'The runner did not press it, so you know best what it does',
            [[go, ''], ...typed, quoted(b.name) ? [`Click ${quoted(b.name)}`, ''] : null], false);
        }
        if (!s.things.length && quoted(s.name)) add(i, 'looks', 3, `${s.name} is shown on the ${called} page`, 'Text only', [[go, `See ${quoted(s.name)}`]]);
      }

      for (const l of top.filter((t) => t.kind === 'link')) {
        const plain = linkName(l.name, p);
        const name = quoted(plain);
        if (!l.to) {
          if (/\b(?:log|sign)[\s_-]?(?:out|off)\b/i.test(l.name)) add(i, 'works', 2, `${l.name} ends the visit`, 'Not followed by the runner, which would have had to stop', [[go, ''], name ? [`Click ${name}`, ''] : null], false);
          continue;
        }
        const to = byPath.get(onlyPath(l.to));
        // One test for each page that is linked to, from the first part that does.
        if (!to || to === p || !name || linked.has(to.path) || l.to.includes('"')) continue;
        linked.add(to.path);
        const there = quoted(to.headings[0] ?? '');
        add(i, 'moves', 2, `"${plain}" on the ${called} page leads to ${names.get(to)}`, `A link on ${p.path}`, [
          [go, ''], [`Click ${name}`, `URL contains "${onlyPath(to.path)}"${to.headings[0] && there ? `; see ${there}` : ''}`],
        ]);
      }
    });
  }
  // Most important of all, and few: they stay when there are more tests than fit.
  return [...flows(usable, names), ...out].slice(0, MAX_DRAFTS);
}

/** Ways through the app the links make: from where it starts to a form, or to a page that leads no further. */
function flows(pages: SeenPage[], names: Map<SeenPage, string>): Draft[] {
  const byPath = new Map(pages.map((p) => [p.path, p]));
  const leads = new Set(pages.map((p) => p.from).filter(Boolean));
  const out: Draft[] = [];
  const kinds = new Set<string>();
  /** How the runner got to a page, from where it started. */
  const wayTo = (p: SeenPage): SeenPage[] | null => {
    const way = [p];
    while (way[0].from && way.length < 10) {
      const before = byPath.get(way[0].from);
      if (!before || !way[0].by || way.includes(before)) return null;
      way.unshift(before);
    }
    return way[0].from ? null : way;
  };
  /** The button that takes the first thing on a page along, such as "Add to cart". */
  const taken = (p: SeenPage) => sectionsOf(p).filter((s) => ['list', 'table', 'content'].includes(s.kind)).flatMap((s) => s.things).find((t) => t.kind === 'button' && !t.row && TAKE.test(t.name) && quoted(t.name));
  for (const p of pages) {
    let way = wayTo(p);
    if (!way) continue;
    let by = p.by;
    const form = sectionsOf(p).find((s) => s.kind === 'form' && s.things.some((t) => t.submit && !HARM.test(t.name)) && !isSignIn(s.things.filter((t) => t.kind === 'field')));
    if (form && !form.things.some((t) => t.kind === 'field')) {
      // Nothing to fill in, as in "Place order": what is sent was picked on a page before.
      const shop = pages.find((q) => q !== p && taken(q) && wayTo(q) && !wayTo(q)!.includes(p) && sectionsOf(q).some((s) => s.things.some((t) => t.to && onlyPath(t.to) === onlyPath(p.path))));
      if (shop && !way.includes(shop)) {
        way = [...wayTo(shop)!, p];
        by = sectionsOf(shop).flatMap((s) => s.things).find((t) => t.to && onlyPath(t.to) === onlyPath(p.path))!.name;
      }
    }
    if (way.length < 2) continue;
    if (!form && (way.length < 3 || leads.has(p.path))) continue;
    // Posts of one blog make one flow.
    const kind = `${p.from} ${onlyPath(p.path).split('/').slice(0, -1).join('/')}`;
    if (!form && kinds.has(kind)) continue;
    kinds.add(kind);
    const steps: [string, string][] = [[`Go to "${way[0].path}"`, way[0].headings[0] && quoted(way[0].headings[0]) ? `See ${quoted(way[0].headings[0])}` : '']];
    let ok = true;
    way.slice(1).forEach((to, n) => {
      const first = taken(way[n]);
      if (first) steps.push([`Click ${quoted(first.name)}`, '']);
      const link = quoted(linkName(to === p ? by! : to.by!, way[n]));
      if (!link) return void (ok = false);
      const see = to.headings[0] && quoted(to.headings[0]);
      steps.push([`Click ${link}`, `URL contains "${onlyPath(to.path)}"${see ? `; see ${see}` : ''}`]);
    });
    const submit = form?.things.find((t) => t.submit);
    if (form && submit) {
      for (const f of form.things.filter((t) => t.kind === 'field')) {
        const step = fill(f);
        if (step) steps.push([step, '']);
        else if (f.required) ok = false;
      }
      const send = quoted(submit.name);
      if (send) steps.push([`Click ${send}`, '']);
      else ok = false;
    }
    if (!ok) continue;
    out.push({
      title: `From ${names.get(way[0])} to ${names.get(p)}${submit ? `: ${submit.name}` : ''}`.slice(0, 300), why: `${way.length} pages, the way a visitor goes`,
      steps: steps.map(([action, expected]) => ({ action, expected })), page: null, section: null, kind: 'flow', priority: 1, ready: !submit,
    });
    if (out.length >= MAX_FLOWS) break;
  }
  return out;
}

export interface Stop {
  /** A page that was seen, or an address that wasn't. */
  path: string;
  marks: { do: 'click' | 'fill' | 'see'; name: string; box: number[] }[];
}

/** The pages a drafted test goes over, and what it touches on each, so it can be drawn before it ever ran. */
export function routeOf(steps: { action: string; expected: string }[], pages: SeenPage[]): Stop[] {
  const find = (path: string) => pages.find((p) => p.path === path) ?? pages.find((p) => onlyPath(p.path) === onlyPath(path));
  const stops: Stop[] = [];
  const arrive = (path: string) => {
    const to = find(path)?.path ?? path;
    if (stops.at(-1)?.path !== to) stops.push({ path: to, marks: [] });
  };
  for (const a of planCase(steps).steps.flatMap((s) => s.actions)) {
    if (a.do === 'goto') {
      arrive(a.url);
      continue;
    }
    const here = stops.at(-1);
    if (!here) continue;
    if (a.do === 'url') {
      const to = pages.find((p) => onlyPath(p.path) === a.contains);
      if (to && !here.path.includes(a.contains)) arrive(to.path);
      continue;
    }
    const page = find(here.path);
    if (!page) continue;
    if (a.do === 'click' || a.do === 'fill' || a.do === 'select' || a.do === 'check' || a.do === 'upload') {
      const kinds = a.do === 'click' ? ['link', 'button', 'field'] : ['field', 'button'];
      const things = sectionsOf(page).flatMap((s) => s.things).filter((t) => kinds.includes(t.kind));
      const t = things.find((x) => same(x.name, a.target)) ?? things.find((x) => same(steady(x.name), a.target));
      if (t?.box.length) here.marks.push({ do: a.do === 'click' ? 'click' : 'fill', name: t.name, box: t.box });
      if (a.do === 'click' && t?.to && find(t.to)) arrive(t.to);
    } else if (a.do === 'see') {
      const s = sectionsOf(page).find((x) => x.box.length && same(x.name, a.text));
      if (s) here.marks.push({ do: 'see', name: s.name, box: s.box });
    }
  }
  return stops;
}

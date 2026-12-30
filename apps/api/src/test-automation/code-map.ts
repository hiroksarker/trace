import { z } from 'zod';

/** What a runner read in the code of a web app (apps/runner/src/codemap.ts): facts about its pages, never the code. */

const Text = z.string().max(500);
const Path = z.string().max(500);
/** `src/pages/Cart.jsx:42` */
const At = z.string().max(600);
const yes = z.literal(true).optional();

export const CodePageSchema = z.object({
  route: Path, name: Text, file: At, files: z.array(At).max(60), headings: z.array(Text).max(10),
  fields: z.array(z.object({
    name: Text, type: z.string().max(40), required: yes, options: z.array(Text).max(20).optional(), good: Text.optional(), before: yes, sometimes: yes, at: At, form: z.number().int().optional(),
    rules: z.array(z.object({ value: Text, says: Text.optional(), at: At })).max(12), tries: z.array(z.object({ value: Text, says: Text })).max(3).optional(),
  })).max(60),
  acts: z.array(z.object({
    name: Text, at: At, form: z.number().int().optional(), submit: yes, row: yes, shared: yes, after: Text.optional(), before: yes, sometimes: yes, hides: z.array(Text).max(5).optional(),
    asks: Text.optional(), sends: Text.optional(), goes: Path.optional(), says: z.array(Text).max(5), fails: z.array(Text).max(5), then: At.optional(),
  })).max(80),
  links: z.array(z.object({ name: Text, to: Path, at: At, shared: yes, before: yes, sometimes: yes })).max(80),
  example: Path.optional(), signIn: Path.optional(), before: z.object({ route: Path, act: Text, at: At }).optional(), shows: z.array(Text).max(10), tests: z.array(At).max(20),
});
export const CodeMapSchema = z.object({
  app: z.string().max(500), framework: z.string().max(40), files: z.number().int().min(0), pages: z.array(CodePageSchema).max(120), notes: z.array(Text).max(20),
});
export type CodeMap = z.infer<typeof CodeMapSchema>;
export type CodePage = z.infer<typeof CodePageSchema>;
type Field = CodePage['fields'][number];
type Act = CodePage['acts'][number];

/** One line of a test: something to do, or something to check, and where the code says so. */
export interface PlanStep { kind: 'do' | 'check'; text: string; at?: string }

export interface PlanTest {
  /** The same each time the code is read, as long as it is about the same thing. */
  key: string;
  useCase: string;
  title: string;
  goal: string;
  steps: PlanStep[];
  /** The pages it goes over, in order. */
  pages: string[];
  priority: 1 | 2 | 3;
  /** False while a person has to say what the page should show. */
  ready: boolean;
}

export const MAX_PLAN = 200;
const MAX_JOURNEYS = 6;

const quoted = (s: string): string | null => (!s.includes('"') ? `"${s}"` : !s.includes("'") ? `'${s}'` : null);
/** For titles and goals, which people read. */
const q = (s: string) => `“${s}”`;
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '');
/** "Cart (2)" is "Cart". A runner finds the link by either. */
const steady = (s: string) => s.replace(/(?:\s+\d+\+?|\s*[([]\d+\+?[)\]])$/, '').trim() || s;
export const fits = (route: string, path: string) => {
  const [a, b] = [route, path.split('?')[0]].map((s) => s.replace(/\/$/, '').split('/'));
  return a.length === b.length && a.every((s, i) => s.startsWith(':') || s === b[i]);
};

const AREAS: [RegExp, string][] = [
  [/(?:log|sign)[-_]?(?:in|up|out)\b|\bauth\b|register|account|profile|password|settings|preferences|onboarding/i, 'Account'],
  [/cart|basket|checkout|\border|payment|\bpay\b|\bshop\b|\bstore\b|product|catalog|\bmenu\b/i, 'Ordering'],
];
const areaOf = (p: CodePage) => AREAS.find(([re]) => re.test(p.route))?.[1] ?? (p.route === '/' ? 'First visit' : p.route.split('/').filter((s) => s && !s.startsWith(':')).length > 1
  ? p.route.split('/').filter((s) => s && !s.startsWith(':'))[0].replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : p.name);
const isSignIn = (fields: Field[]) => fields.filter((f) => f.type === 'password').length === 1 && fields.length <= 3;
const act = (kind: PlanStep['kind'], text: string, at?: string): PlanStep => ({ kind, text, ...(at ? { at } : {}) });

/** A step that fills in a field; null for one that can't be. */
function fill(f: Field, value = f.good ?? 'Test'): PlanStep | null {
  const name = quoted(f.name);
  const v = quoted(value);
  if (name && value === '' && !['checkbox', 'radio', 'select', 'file', 'range', 'color'].includes(f.type)) return act('do', `Empty ${name}`, f.at);
  if (!name || !v) return null;
  switch (f.type) {
    case 'checkbox': return act('do', `Tick ${name}`, f.at);
    case 'radio': return act('do', `Click ${name}`, f.at);
    case 'select': return f.options?.length ? act('do', `Select ${v} from ${name}`, f.at) : null;
    case 'file': return act('do', `Upload "sample.pdf" to ${name}`, f.at);
    case 'range': case 'color': return null;
  }
  return act('do', `Type ${v} into ${name}`, f.at);
}

/** The tests the code calls for, by use case, each step with the line it comes from. No AI is needed. */
export function planOf(map: CodeMap, seen: string[] = []): PlanTest[] {
  const pages = map.pages;
  const out: PlanTest[] = [];
  const page = (route: string) => pages.find((p) => p.route === route) ?? pages.find((p) => fits(p.route, route));
  /** An address of a page; null when it has parts that nobody gave a value yet. */
  const address = (p: CodePage) => (p.route.includes('/:') ? p.example ?? seen.find((s) => fits(p.route, s)) ?? null : p.route);
  const formOf = (p: CodePage, a: Act) => (a.form ? p.fields.filter((f) => f.form === a.form && !f.sometimes) : p.fields.filter((f) => !f.form && !f.tries && !f.sometimes && !a.row && !a.after && f.rules.length > 0));
  /** Fills in what a button needs. A sign-in uses the test account. */
  const filled = (p: CodePage, a: Act, not?: Field): (PlanStep | null)[] => {
    const fields = formOf(p, a);
    const enters = isSignIn(fields);
    return fields.filter((f) => f !== not && (f.type !== 'select' || f.required)).flatMap((f) => {
      const v = !enters ? undefined : f.type === 'password' ? '{{password}}' : f.type === 'checkbox' ? undefined : '{{user}}';
      const s = fill(f, v);
      return s || f.required ? [s] : [];
    });
  };
  const click = (name: string, at?: string) => {
    const n = quoted(name);
    return n ? act('do', `Click ${n}`, at) : null;
  };
  const see = (text: string, at?: string) => {
    const t = quoted(text);
    return t ? act('check', `See ${t}`, at) : null;
  };
  const gone = (text: string, at?: string) => {
    const t = quoted(text);
    return t ? act('check', `Not see ${t}`, at) : null;
  };
  const at = (path: string, where?: string) => act('check', path === '/' ? `URL contains "/"` : `URL contains "${path.replace(/\/:.*$/, '')}"`, where);
  type Way = { steps: (PlanStep | null)[]; pages: string[] };
  const signIn = (p: CodePage) => p.acts.find((a) => a.submit && isSignIn(formOf(p, a)));

  /** The way to a page with everything on it: what has to be pressed elsewhere first, too. */
  const arrive = (p: CodePage, deep = 0): Way | null => {
    const path = address(p);
    if (deep > 3) return null;
    const login = p.signIn && !p.before ? pages.find((o) => fits(o.route, p.signIn!)) : undefined;
    const enter = login && signIn(login);
    if (login && enter && login !== p) return path ? { steps: [act('do', `Go to "${login.route}"`, login.file), ...filled(login, enter), click(enter.name, enter.at), gone(formOf(login, enter).find((f) => f.type === 'password')!.name), act('do', `Go to "${path}"`, p.file)], pages: [login.route, p.route] } : null;
    if (!p.before) return path && !path.includes('"') ? { steps: [act('do', `Go to "${path}"`, p.file)], pages: [p.route] } : null;
    const from = page(p.before.route);
    const a = from?.acts.find((x) => x.name === p.before!.act);
    const way = from && a && arrive(from, deep + 1);
    if (!way || !a || !from) return null;
    const steps = [...way.steps, ...filled(from, a), click(a.name, a.at)];
    if (a.goes && fits(p.route, a.goes)) return { steps, pages: [...way.pages, p.route] };
    const now = (a.goes && page(a.goes)) || from;
    const l = now.links.find((x) => fits(p.route, x.to) && !x.sometimes);
    // Opening the address again would empty what the app only remembers.
    return l ? { steps: [...steps, click(steady(l.name), l.at)], pages: [...way.pages, ...(now === from ? [] : [now.route]), p.route] } : null;
  };

  const add = (p: CodePage, about: string, priority: 1 | 2 | 3, title: string, goal: string, way: (string)[], steps: (PlanStep | null)[], ready = true, useCase = areaOf(p)) => {
    const key = `${p.route} ${about}`.slice(0, 500);
    if (out.length >= MAX_PLAN || steps.includes(null) || out.some((t) => t.key === key || (t.title === title && t.useCase === useCase))) return;
    out.push({ key, useCase, title: title.slice(0, 300), goal: goal.replace(/([.!?]”)\./g, '$1').slice(0, 1000), steps: steps as PlanStep[], pages: [...new Set(way)], priority, ready });
  };
  /** What a button does, as checks, and in words. */
  const after = (a: Act): { checks: (PlanStep | null)[]; words: string } | null => {
    if (a.says.length || a.goes) {
      const to = a.goes ? page(a.goes) : undefined;
      const words = [...(a.goes ? [`lead to ${to?.name ?? a.goes}`] : []), ...(a.says.length ? [`say ${q(a.says[0])}`] : [])].join(' and ');
      return { checks: [...(a.goes ? [at(a.goes, a.then)] : []), ...a.says.slice(0, 2).map((s) => see(s, a.then))], words };
    }
    return a.hides?.length ? { checks: a.hides.slice(0, 1).map((s) => gone(s, a.then)), words: `take ${q(a.hides[0])} away` } : null;
  };
  const third = (words: string) => words.replace(/\b(lead|say|take)\b/g, '$1s');

  for (const p of pages) {
    const way = arrive(p);
    if (p.signIn) {
      const path = address(p);
      const to = page(p.signIn);
      if (path) {
        add(p, 'signed out', 1, `${p.name} asks people who are signed out to sign in`, `Open ${p.name} without an account. The app must go to ${to?.name ?? p.signIn} and show nothing of the page.`, [p.route, ...(to ? [to.route] : [])],
          [act('do', `Go to "${path}"`, p.file), at(p.signIn), ...(to?.headings[0] ? [see(to.headings[0], to.file)] : []), ...(p.shows[0] ? [gone(p.shows[0], p.file)] : [])]);
      }
    }
    if (!way) continue;
    const go = way.steps;
    const usable = p.acts.filter((a) => !a.sometimes && !(a.shared && out.some((t) => t.key.endsWith(` press ${a.name}`))));
    const start = (a: { before?: true }) => (a.before || !p.before || p.signIn ? { steps: go, pages: way.pages } : { steps: [act('do', `Go to "${address(p)}"`, p.file)], pages: [p.route] });

    // What the page has only after something was done elsewhere.
    if (p.before && p.shows.length && !p.signIn) {
      const best = [...p.shows].sort((a, b) => Number(/\d/.test(b)) - Number(/\d/.test(a)) || b.length - a.length).slice(0, 2);
      const from = page(p.before.route);
      add(p, 'shows', 1, `After ${q(p.before.act)}, ${p.name} shows ${q(best[0])}`, `Press ${q(p.before.act)} on ${from?.name ?? p.before.route} and open ${p.name}. It must show ${list(best.map(q))}.`, way.pages, [...go, ...best.map((t) => see(t, p.file))]);
      const first = p.headings[0];
      if (first && address(p) && !p.shows.includes(first)) add(p, 'without', 2, `${p.name} says ${q(first)} when nothing was done before`, `Open ${p.name} right away. It must say ${q(first)} and show nothing else.`, [p.route], [act('do', `Go to "${address(p)}"`, p.file), see(first, p.file), gone(best[0], p.file)]);
    }

    for (const a of usable) {
      if (a.after) continue;
      const { steps: begin, pages: over } = start(a);
      const fields = formOf(p, a);
      const enters = isSignIn(fields) && a.submit;
      const does = after(a);
      const opens = usable.filter((x) => x.after === a.name);
      const keeps = opens.find((x) => x.hides?.length && !x.says.length && !x.goes);
      const goesOn = opens.find((x) => x !== keeps && after(x));
      const name = click(a.name, a.at);
      const all = filled(p, a);
      const isGood = fields.length ? `Fill in ${list(fields.map((f) => f.name))} on ${p.name}` : `Open ${p.name}`;
      const ways = [...over, ...(a.goes ? [page(a.goes)?.route ?? a.goes] : [])];
      if (keeps && goesOn && does) {
        const last = after(goesOn)!;
        add(p, `press ${a.name}`, 1, `${q(a.name)} asks first: ${q(keeps.name)} stops it, ${q(goesOn.name)} goes on`,
          `Press ${q(a.name)} on ${p.name}. It must ask first. ${q(keeps.name)} must change nothing, and ${q(goesOn.name)} must ${last.words}.`, [...over, ...(goesOn.goes ? [page(goesOn.goes)?.route ?? goesOn.goes] : [])],
          [...begin, name, ...does.checks, click(keeps.name, keeps.at), ...after(keeps)!.checks, name, click(goesOn.name, goesOn.at), ...last.checks]);
      } else if (a.asks && does) {
        add(p, `press ${a.name}`, 1, `${q(a.name)} asks before it goes on`, `Press ${q(a.name)} on ${p.name}. The browser asks ${q(a.asks)}. Answering no must change nothing, and answering yes must ${does.words}.`, ways,
          [...begin, ...all, act('do', 'Dismiss the pop-up', a.at), name, ...(a.says[0] ? [gone(a.says[0], a.then)] : []), act('do', 'Accept the pop-up', a.at), name, ...does.checks]);
      } else if (does) {
        add(p, `press ${a.name}`, enters || a.submit || a.before ? 1 : 2, enters ? `Signing in with the right password ${third(does.words)}` : `${q(a.name)} on ${p.name} ${third(does.words)}`,
          `${isGood} and press ${q(a.name)}. It must ${does.words}.${enters ? ' Set user and password in the environment.' : ''}`, ways, [...begin, ...all, name, ...does.checks]);
      } else if (enters && name) {
        add(p, `press ${a.name}`, 1, 'Signing in with the right password works', `Sign in on ${p.name} with the test account. The form must be gone afterwards. Set user and password in the environment.`, ways, [...begin, ...all, name, gone(fields.find((f) => f.type === 'password')!.name, a.at)]);
      } else if (!opens.length && (a.submit || a.sends) && name) {
        add(p, `press ${a.name}`, 1, `${q(a.name)} on ${p.name} does its job`, `${isGood} and press ${q(a.name)}. The code doesn’t say what the page shows then, so say what it must be.`, ways, [...begin, ...all, name], false);
      }
      for (const o of keeps && goesOn ? opens.filter((x) => x !== keeps && x !== goesOn) : opens) {
        const then = after(o);
        if (then) add(p, `press ${a.name} ${o.name}`, 2, `${q(o.name)} after ${q(a.name)} ${third(then.words)}`, `Press ${q(a.name)} on ${p.name}, then ${q(o.name)}. It must ${then.words}.`, ways, [...begin, name, ...(does?.checks ?? []), click(o.name, o.at), ...then.checks]);
      }

      // Each rule the code has, broken on its own.
      if (!a.submit && !fields.some((f) => f.rules.length)) continue;
      const stays = quoted(a.name);
      for (const f of fields) {
        for (const r of f.rules.slice(0, 4)) {
          if (enters && !r.says && r.value === '') continue;
          const wrong = r.value === '' && ['checkbox', 'radio', 'select', 'file'].includes(f.type) ? null : fill(f, r.value);
          const path = address(p)!;
          const how = r.value === '' ? (f.type === 'checkbox' ? `with ${q(f.name)} not ticked` : `without ${f.name}`) : r.value.length > 40 ? `with too long a ${f.name}` : `with ${q(r.value)} as ${f.name}`;
          // A field that starts with something in it has to be emptied.
          const others = fields.flatMap((x): (PlanStep | null)[] => (x === f ? (wrong ? [wrong] : []) : filled(p, a, f).filter((s) => s?.at === x.at && s?.text.includes(x.name))));
          add(p, `rule ${a.name} ${f.name} ${r.value}`, r.says ? 1 : 2, `${q(a.name)} ${how} ${r.says ? `says ${q(r.says)}` : 'is refused'}`,
            `${fields.length > 1 ? `Fill in the rest of ${p.name} correctly` : `Open ${p.name}`} and press ${q(a.name)} ${how}. ${r.says ? `The page must say ${q(r.says)}` : 'The form must stay as it is'}${a.says[0] ? ` and ${r.says ? 'not' : 'not say'} ${q(a.says[0])}` : ''}.`, over,
            [...begin, ...others, name, r.says ? see(r.says, r.at) : !stays ? null : act('check', `See ${stays}`, r.at), ...(a.says[0] ? [gone(a.says[0], a.then)] : path !== '/' && a.goes ? [at(path)] : [])]);
        }
      }
    }

    for (const f of p.fields.filter((x) => x.tries?.length && !x.sometimes)) {
      const t = f.tries![0];
      const { steps: begin, pages: over } = start(f);
      add(p, `type ${f.name}`, 2, `${q(f.name)} says ${q(t.says)} when nothing matches`, `Type something no one has into ${q(f.name)} on ${p.name}. The page must say ${q(t.says)}, and emptying the field must bring everything back.`, over,
        [...begin, fill(f, t.value), see(t.says, p.file), fill(f, ''), gone(t.says, p.file)]);
    }
  }

  for (const j of journeys(pages, { filled, click, see, at, page, address })) add(j.page, 'journey', 1, j.title, j.goal, j.pages, j.steps);

  for (const area of new Set(pages.map(areaOf))) {
    const open = pages.filter((p) => areaOf(p) === area && !p.signIn && p.headings[0] && address(p) && !address(p)!.includes('"'));
    if (!open.length) continue;
    add(open[0], `opens ${area}`, 3, open.length > 1 ? `Every page of ${area} opens` : `${open[0].name} opens`, `Open ${list(open.map((p) => p.name))}. ${open.length > 1 ? 'Each' : 'It'} must show its heading.`, open.map((p) => p.route),
      open.slice(0, 10).flatMap((p) => [act('do', `Go to "${address(p)}"`, p.file), see(p.headings[0], p.file)]), true, area);
  }
  const order = [...new Set(out.map((t) => t.useCase))];
  return out.sort((a, b) => order.indexOf(a.useCase) - order.indexOf(b.useCase) || a.priority - b.priority);
}

interface Tools {
  filled: (p: CodePage, a: Act) => (PlanStep | null)[];
  click: (name: string, at?: string) => PlanStep | null;
  see: (text: string, at?: string) => PlanStep | null;
  at: (path: string, where?: string) => PlanStep;
  page: (route: string) => CodePage | undefined;
  address: (p: CodePage) => string | null;
}

/** The whole way of a visitor, from the first page to a form that is sent, by the links and buttons on the way. */
function journeys(pages: CodePage[], t: Tools) {
  const home = pages.find((p) => p.route === '/');
  const out: { page: CodePage; title: string; goal: string; pages: string[]; steps: (PlanStep | null)[] }[] = [];
  if (!home) return out;
  type Way = { steps: (PlanStep | null)[]; pages: CodePage[] };
  const move = (way: Way, p: CodePage, via: { name: string; at?: string }): Way => ({
    pages: [...way.pages, p], steps: [...way.steps, t.click(steady(via.name), via.at), ...(p.route === '/' ? [] : [t.at(t.address(p) ?? p.route)])],
  });
  const wayTo = (p: CodePage, left: number, not: CodePage[] = []): Way | null => {
    if (p === home) return { steps: [{ kind: 'do', text: 'Go to "/"', at: home.file }], pages: [home] };
    if (left <= 0 || not.includes(p)) return null;
    const past = [...not, p];
    // First what has to be done elsewhere.
    const from = p.before && t.page(p.before.route);
    const first = from?.acts.find((a) => a.name === p.before!.act);
    if (from && first) {
      const way = wayTo(from, left - 1, past);
      if (!way) return null;
      const done = { ...way, steps: [...way.steps, ...t.filled(from, first), t.click(first.name, first.at)] };
      if (first.goes && fits(p.route, first.goes)) return { pages: [...done.pages, p], steps: [...done.steps, t.at(p.route)] };
      const l = from.links.find((x) => fits(p.route, x.to) && !x.sometimes);
      return l ? move(done, p, l) : null;
    }
    // A link in the page itself is the way it is meant; the menu is there for the rest.
    for (const shared of [false, true]) {
      for (const o of pages) {
        const l = o.links.find((x) => fits(p.route, x.to) && !!x.shared === shared && !x.sometimes);
        const way = l && o !== p && wayTo(o, left - 1, past);
        if (l && way) return move(way, p, l);
      }
    }
    return null;
  };
  for (const p of pages) {
    const a = p.acts.find((x) => x.submit && !x.sometimes && !x.after && (x.says.length || x.goes));
    if (!a || p.signIn || out.length >= MAX_JOURNEYS) continue;
    const way = wayTo(p, 6);
    if (!way || way.pages.length < 3) continue;
    const says = a.says[0];
    out.push({
      page: p, title: `A visitor goes from ${home.name} to ${says ? q(says) : q(a.name)}`, pages: way.pages.map((x) => x.route),
      goal: `Go the whole way of a visitor: ${list(way.pages.map((x) => x.name))}. ${says ? `At the end the page must say ${q(says)}.` : `${q(a.name)} must lead on.`}`,
      steps: [...way.steps, ...t.filled(p, a), t.click(a.name, a.at), ...(a.goes ? [t.at(a.goes, a.then)] : []), ...(says ? [t.see(says, a.then)] : [])],
    });
  }
  return out;
}

/** The steps of a test case: what is checked goes with the step before it. */
export function caseSteps(steps: PlanStep[]): { action: string; expected: string }[] {
  const out: { action: string; expected: string }[] = [];
  for (const s of steps) {
    const last = out.at(-1);
    if (s.kind === 'do') out.push({ action: s.text, expected: '' });
    else if (last) last.expected = last.expected ? `${last.expected}; ${s.text}` : s.text;
    else out.push({ action: '', expected: s.text });
  }
  return out;
}

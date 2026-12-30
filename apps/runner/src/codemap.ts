import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { type Bound, type Module, type Node, Scope, Source, type State, UNKNOWN, unwrap, bindStatement, bindValue } from './source.js';

/**
 * What the code of a web app says about its pages: which files make each one, what a person can fill in and press
 * there, the rules it checks, and what it shows and where it goes afterwards. Only these facts leave the computer,
 * never the code.
 */

/** A place in the code, as `src/Cart.tsx:42`. */
type At = string;

export interface CodeRule {
  /** What to type to break it; '' leaves the field empty. */
  value: string;
  says?: string;
  at: At;
}
export interface CodeTry { value: string; says: string }
export interface CodeField {
  name: string;
  type: string;
  required?: true;
  options?: string[];
  rules: CodeRule[];
  /** Something it takes. */
  good?: string;
  /** What the page says as soon as this is typed. */
  tries?: CodeTry[];
  before?: true;
  at: At;
  form?: number;
}
export interface CodeAct {
  name: string;
  at: At;
  form?: number;
  submit?: true;
  /** One of several that look alike, as in a list. */
  row?: true;
  /** On every page, as in a menu. */
  shared?: true;
  /** Shown only after this other button was pressed. */
  after?: string;
  /** Shown only once the page has what `CodePage.before` puts there. */
  before?: true;
  /** What is gone from the page afterwards. */
  hides?: string[];
  /** Shown only at certain times, which the code alone can't tell. */
  sometimes?: true;
  /** The browser's own question before it goes on. */
  asks?: string;
  sends?: string;
  goes?: string;
  says: string[];
  /** Said by it when something goes wrong elsewhere, such as at the server. */
  fails: string[];
  /** Where what it says or does is written. */
  then?: At;
}
export interface CodeLink { name: string; to: string; at: At; shared?: true; sometimes?: true }
export interface CodePage {
  route: string;
  name: string;
  file: string;
  /** Every file it is made of, itself first. */
  files: string[];
  headings: string[];
  fields: CodeField[];
  acts: CodeAct[];
  links: CodeLink[];
  /** An address of it, when its own has parts that change, such as `/menu/1` for `/menu/:id`. */
  example?: string;
  /** Where a person who isn't signed in is sent. */
  signIn?: string;
  /** What to press elsewhere so that this page has something on it, such as "Add" in a shop before its cart. */
  before?: { route: string; act: string; at: At };
  /** What it says then. */
  shows: string[];
  /** Tests in the code that open it. */
  tests: string[];
}
export interface CodeMap {
  app: string;
  framework: string;
  files: number;
  pages: CodePage[];
  notes: string[];
}

const MOST_PAGES = 120;
const FRAMEWORKS: [string, string][] = [
  ['next', 'Next.js'], ['nuxt', 'Nuxt'], ['@sveltejs/kit', 'SvelteKit'], ['react-router-dom', 'React Router'], ['react-router', 'React Router'], ['vue-router', 'Vue Router'], ['react', 'React'], ['preact', 'Preact'], ['vue', 'Vue'], ['svelte', 'Svelte'],
];
const SIGN_IN = /(?:log|sign)[-_]?in|\/auth\b/i;

/** The folders in a project with a web app, by what they are built with. */
export function appsIn(root: string): { dir: string; framework: string }[] {
  const found: { dir: string; framework: string }[] = [];
  let left = 2000;
  const look = (dir: string, depth: number) => {
    if (left-- <= 0) return;
    let entries: string[] = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() || e.isFile()).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort();
    } catch {
      return;
    }
    if (entries.includes('package.json')) {
      try {
        const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
        const hit = FRAMEWORKS.find(([name]) => p.dependencies?.[name] ?? p.devDependencies?.[name]);
        // A library of buttons has React too, but nothing that starts it.
        if (hit && (p.scripts?.dev || p.scripts?.start || p.scripts?.serve || entries.includes('index.html'))) found.push({ dir, framework: hit[1] });
      } catch {
        // Not a package.json anyone can read.
      }
    }
    if (depth < 3) for (const e of entries) if (e.endsWith('/') && !e.startsWith('.') && !/^(?:node_modules|dist|build|out|vendor|coverage|src)\/$/.test(e)) look(join(dir, e), depth + 1);
  };
  look(root, 0);
  if (!found.length && existsSync(join(root, 'index.html'))) found.push({ dir: root, framework: 'HTML' });
  return found;
}

export function mapOf(root: string): CodeMap {
  const apps = appsIn(root);
  if (!apps.length) throw new Error('No web app was found in this project. Trace reads apps made with React, Next.js, Vue, Nuxt, Svelte or plain HTML.');
  const maps = apps.slice(0, 8).map((a) => new Reader(new Source(root, a.dir), a.framework).read());
  const best = maps.reduce((a, b) => (b.pages.length > a.pages.length ? b : a));
  const others = apps.filter((_, i) => maps[i] !== best).map((a) => basename(a.dir));
  if (others.length) best.notes.push(`This project has other web apps too: ${others.slice(0, 5).join(', ')}. The plan is for the one with the most pages.`);
  return best;
}

interface Gate { test: Node; scope: Scope; want: boolean }
interface Item {
  gates: Gate[];
  at: At;
}
interface Text extends Item { kind: 'heading' | 'alert' | 'text'; nodes: Node[]; scope: Scope }
interface Field extends Item { name: string; hint: string; type: string; key: string; required: boolean; native: CodeRule[]; options?: string[]; bind?: { state: State; key?: string }; form?: Form }
interface Act extends Item { name: string; scope: Scope; run: { node: Node; scope: Scope }[]; submit: boolean; row: boolean; shared: boolean; form?: Form; names: { nodes: Node[]; scope: Scope } }
interface Link extends Item { name: string; to: string; shared: boolean }
interface Away { to: string; gates: Gate[] | null }
interface Form { bare?: boolean; run?: { node: Node; scope: Scope }; n: number; id?: string }
interface Page { texts: Text[]; fields: Field[]; acts: Act[]; links: Link[]; labels: Map<string, string>; files: Set<string>; forms: number; aways: Away[]; budget: number }
interface Place { at?: At; /** Its place in a list, from the second on. */ nth?: number; form?: Form; label?: string; row?: boolean; shared?: boolean; outlet?: () => void }
interface Route { path: string; file: string; walk: (page: Page) => void; name: string; signIn?: string }

interface Read { r: Route; example?: string; p: Page; acts: { a: Act; done: Done }[] }

/** What pressing something does. */
interface Done { says: string[]; fails: string[]; sets: Map<State, unknown>; goes?: string; sends?: string; asks?: string; then?: At; rules: { test: Node; scope: Scope; done: Done; at: At }[] }
const nothing = (base?: Map<State, unknown>): Done => ({ says: [], fails: [], sets: new Map(base), rules: [] });
type Mode = 'ok' | 'fail' | 'maybe';

class Reader {
  private readonly notes: string[] = [];

  constructor(private readonly src: Source, private readonly framework: string) {}

  read(): CodeMap {
    const found: Read[] = [];
    // Pages with an address that changes come last: by then a link to one of them may be known.
    const routes = this.routes();
    for (const r of [...routes.filter((x) => !x.path.includes('/:')), ...routes.filter((x) => x.path.includes('/:'))]) {
      if (found.some((f) => f.r.path === r.path) || r.path.includes('*')) continue;
      if (found.length >= MOST_PAGES) {
        this.notes.push(`Only the first ${MOST_PAGES} pages were read.`);
        break;
      }
      const example = r.path.includes('/:') ? found.flatMap((f) => f.p.links).find((l) => fits(r.path, l.to))?.to : undefined;
      const x: Read = { r, example, p: { texts: [], fields: [], acts: [], links: [], labels: new Map(), files: new Set([r.file]), forms: 0, aways: [], budget: 6000 }, acts: [] };
      this.on(x);
      r.walk(x.p);
      x.acts = x.p.acts.map((a) => ({ a, done: this.press(a) }));
      found.push(x);
    }
    const tests = this.tested();
    const pages = found.map((x) => this.page(x, found, tests));
    if (!pages.length) this.notes.push('No pages were found in the code.');
    return { app: this.src.name(this.src.app), framework: this.framework, files: this.src.files.length, pages, notes: this.notes };
  }

  /** Looks at a page as it is at its example address. */
  private on(x: Read) {
    const names = x.r.path.split('/');
    const parts = (x.example ?? '').split('/');
    this.src.params = x.example ? Object.fromEntries(names.flatMap((n, i) => (n.startsWith(':') ? [[n.slice(1), parts[i]]] : []))) : {};
  }

  private at(n: Node, scope: Scope): At {
    const line = n?.loc?.start?.line;
    return this.src.name(scope.mod.file) + (line ? `:${line}` : '');
  }

  // ---- which pages there are ----

  private routes(): Route[] {
    const out: Route[] = [];
    const file = (f: string) => this.src.name(f).slice(this.src.name(this.src.app) ? this.src.name(this.src.app).length + 1 : 0);
    const param = (s: string) => s.replace(/\[\[?\.\.\.(\w+)\]\]?/g, '*').replace(/\[(\w+)\]/g, ':$1');
    const folders = (f: string, base: RegExp) => `/${param(file(f).replace(base, '')).split('/').filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith('@')).join('/')}`;
    const whole = (f: string, path: string, around: string[] = []) => {
      const mod = this.src.module(f);
      const page = mod && this.src.bound('default', { ...mod.scope, mod, find: () => undefined } as unknown as Scope);
      const main: Bound | undefined = page ?? (mod?.template ? { node: { type: 'Template', mod }, scope: mod.scope } : mod?.exports.get('default') && this.defaultOf(mod));
      if (!mod || !main) return;
      out.push({
        path, file: f, name: '',
        walk: (p) => {
          for (const a of around) {
            const m = this.src.module(a);
            const b = m && (m.template ? { node: { type: 'Template', mod: m }, scope: m.scope } : this.defaultOf(m));
            if (b) this.component(b, new Map(), p, [], { shared: true });
          }
          this.component(main, new Map(), p, [], {});
        },
      });
    };
    for (const f of this.src.files) {
      const at = file(f);
      if (this.framework === 'Next.js' && /(?:^|^src\/)app\/(?:.*\/)?page\.[jt]sx?$/.test(at)) {
        const path = folders(f, /^(?:src\/)?app\/|page\.[jt]sx?$/g);
        const dir = at.replace(/page\.[jt]sx?$/, '');
        whole(f, path, this.src.files.filter((l) => /(?:^|\/)layout\.[jt]sx?$/.test(file(l)) && dir.startsWith(file(l).replace(/layout\.[jt]sx?$/, ''))));
      } else if (this.framework === 'Next.js' && /(?:^|^src\/)pages\/(?!api\/)(?!_)(?!.*\/_).*\.[jt]sx?$/.test(at) && !/pages\/(?:404|500)\./.test(at)) {
        whole(f, folders(f, /^(?:src\/)?pages\/|(?:\/?index)?\.[jt]sx?$/g), this.src.files.filter((l) => /(?:^|^src\/)pages\/_app\.[jt]sx?$/.test(file(l))));
      } else if (this.framework === 'Nuxt' && /(?:^|^app\/)pages\/.*\.vue$/.test(at)) whole(f, folders(f, /^(?:app\/)?pages\/|(?:\/?index)?\.vue$/g), this.src.files.filter((l) => /(?:^|\/)layouts\/default\.vue$|^(?:app\/)?app\.vue$/.test(file(l))));
      else if (this.framework === 'SvelteKit' && /(?:^|\/)routes\/(?:.*\/)?\+page\.svelte$/.test(at)) {
        const dir = at.replace(/\+page\.svelte$/, '');
        whole(f, folders(f, /^.*?routes\/|\+page\.svelte$/g), this.src.files.filter((l) => l.endsWith('+layout.svelte') && dir.startsWith(file(l).replace(/\+layout\.svelte$/, ''))));
      }
    }
    if (!out.length) for (const f of this.src.files) if (/\.(?:[jt]sx?|mjs)$/.test(f)) this.written(f, out);
    if (!out.length && this.framework !== 'HTML') this.only(out);
    if (!out.length) {
      for (const f of this.src.files.filter((x) => x.endsWith('.html'))) whole(f, `/${file(f).replace(/^(?:public|src|static)\//, '').replace(/(?:^|\/)index\.html$/, '')}`);
    }
    const depth = (p: string) => (p === '/' ? 0 : p.split('/').length);
    return out.sort((a, b) => depth(a.path) - depth(b.path));
  }

  private defaultOf(mod: Module): Bound | undefined {
    const n = mod.exports.get('default');
    return n && (n.type === 'Identifier' ? this.src.bound(n.name, mod.scope) : { node: n, scope: mod.scope });
  }

  /** Routes written as `<Route path element>` or as a list of `{ path, element }`. */
  private written(f: string, out: Route[]) {
    const text = this.src.text(f);
    if (!/\bRoute\b|\bpath\s*:/.test(text)) return;
    const mod = this.src.module(f);
    if (!mod) return;
    type Around = { node: Node; scope: Scope }[];
    const path = (up: string, own: string) => (own.startsWith('/') ? own : `${up.replace(/\/$/, '')}/${own}`).replace(/\/+$/, '').replace(/\/\*$/, '') || '/';
    const make = (p: string, element: Node, scope: Scope, around: Around, chrome?: { node: Node; scope: Scope }) => {
      const main = this.named(element, scope);
      out.push({
        path: p, file: main?.scope.mod.file ?? f, name: main?.name ?? '',
        walk: (page) => {
          const layers = [...around, { node: element, scope }];
          const inner = (i: number): void => {
            const last = i === layers.length - 1;
            this.jsx(layers[i].node, layers[i].scope, page, [], { shared: !last, outlet: last ? undefined : () => inner(i + 1) });
          };
          if (chrome) this.component({ node: chrome.node, scope: chrome.scope }, new Map(), page, [], { shared: true, outlet: () => {} });
          inner(0);
        },
        signIn: undefined,
      });
    };
    const jsxOf = (n: Node): Node | null => {
      n = unwrap(n);
      if (!n) return null;
      if (n.type === 'JSXElement' || n.type === 'JSXFragment') return n;
      // `component={Cart}`, `() => import('./Cart.vue')` and `lazy(() => import('./Cart'))`.
      return { type: 'JSXElement', openingElement: { name: n.type === 'Identifier' ? { type: 'JSXIdentifier', name: n.name } : { type: 'Given', node: n }, attributes: [] }, children: [], loc: n.loc };
    };
    const list = (n: Node, scope: Scope, up: string, around: Around, chrome?: { node: Node; scope: Scope }): void => {
      n = unwrap(n);
      if (n?.type === 'Identifier') {
        const b = this.src.bound(n.name, scope);
        if (b && 'node' in b) list(b.node, b.scope, up, around, chrome);
        return;
      }
      for (const e of n?.elements ?? []) {
        const o = unwrap(e);
        if (o?.type === 'SpreadElement') list(o.argument, scope, up, around, chrome);
        if (o?.type !== 'ObjectExpression') continue;
        const get = (k: string) => o.properties.find((p: Node) => (p.key?.name ?? p.key?.value) === k)?.value;
        const own = get('index') ? '' : this.src.value(get('path') ?? { type: 'StringLiteral', value: '' }, scope);
        if (typeof own !== 'string') continue;
        const element = jsxOf(get('element') ?? get('component') ?? get('Component'));
        const kids = get('children');
        const here = path(up, own);
        if (kids) list(kids, scope, here, element ? [...around, { node: element, scope }] : around, chrome);
        else if (element) make(here, element, scope, around, chrome);
      }
    };
    const visit = (n: Node, up: string, around: Around, scope: Scope, chrome?: { node: Node; scope: Scope }): void => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return void n.forEach((x) => visit(x, up, around, scope, chrome));
      if (/Function/.test(n.type ?? '') && n !== chrome?.node && this.hasRoutes(n)) chrome ??= { node: n, scope };
      if (n.type === 'JSXElement' && /^(?:\w*Route)$/.test(n.openingElement.name.name ?? '')) {
        const el = n.openingElement;
        const own = this.attr(el, 'path', scope);
        const said = own ? this.value(own) : '';
        const element = jsxOf(this.raw(el, 'element') ?? this.raw(el, 'component') ?? this.raw(el, 'Component')) ?? n.children.find((c: Node) => c.type === 'JSXElement' && !/Route$/.test(c.openingElement.name.name ?? ''));
        const here = typeof said === 'string' ? path(up, said) : up;
        const kids = n.children.filter((c: Node) => c.type === 'JSXElement' && /Route$/.test(c.openingElement.name.name ?? ''));
        if (kids.length) visit(kids, here, element ? [...around, { node: element, scope }] : around, scope, chrome);
        else if (element && (own || el.attributes.some((a: Node) => a.name?.name === 'index'))) {
          // `<PrivateRoute path>` guards what it holds.
          make(here, el.name.name === 'Route' ? element : { ...n, children: [element] }, scope, around, chrome);
        }
        return;
      }
      if (n.type === 'CallExpression') {
        const called = n.callee.name ?? n.callee.property?.name ?? '';
        if (/^create\w*Router$|^useRoutes$|^defineRoutes$/.test(called)) {
          const a = unwrap(n.arguments[0]);
          return list(a?.type === 'ObjectExpression' ? a.properties.find((p: Node) => p.key?.name === 'routes')?.value : a, scope, '/', [], this.framework.startsWith('Vue') ? this.root() : undefined);
        }
      }
      for (const k of Object.keys(n)) if (k !== 'loc' && k !== 'extra' && typeof n[k] === 'object') visit(n[k], up, around, scope, chrome);
    };
    visit(mod.body, '/', [], mod.scope);
  }

  private hasRoutes(n: Node): boolean {
    if (!n || typeof n !== 'object') return false;
    if (Array.isArray(n)) return n.some((x) => this.hasRoutes(x));
    if (n.type === 'JSXElement' && /^(?:Routes|Switch)$/.test(n.openingElement.name.name ?? '')) return true;
    return Object.keys(n).some((k) => k !== 'loc' && typeof n[k] === 'object' && this.hasRoutes(n[k]));
  }

  /** App.vue, with the menu that is on every page. */
  private root(): { node: Node; scope: Scope } | undefined {
    const f = this.src.files.find((x) => /(?:^|\/)App\.vue$/.test(x));
    const mod = f && this.src.module(f);
    return mod ? { node: { type: 'Template', mod }, scope: mod.scope } : undefined;
  }

  /** An app without pages of its own: all of it is one. */
  private only(out: Route[]) {
    const f = this.src.files.find((x) => /(?:^|\/)(?:src\/)?(?:App|main|index)\.(?:[jt]sx?|vue|svelte)$/.test(x) && /App\./.test(x)) ?? this.src.files.find((x) => /(?:^|\/)src\/(?:main|index)\.[jt]sx$/.test(x));
    const mod = f && this.src.module(f);
    if (!f || !mod) return;
    const b = mod.template ? { node: { type: 'Template', mod }, scope: mod.scope } : this.defaultOf(mod) ?? this.src.bound('App', mod.scope);
    if (b) out.push({ path: '/', file: f, name: '', walk: (p) => this.component(b, new Map(), p, [], {}) });
  }

  /** The component a route shows, for its name and file: the innermost one written in this project. */
  private named(n: Node, scope: Scope): { name: string; scope: Scope } | null {
    const kids: Node[] = (n.children ?? []).filter((c: Node) => c.type === 'JSXElement');
    for (const k of kids) {
      const found = this.named(k, scope);
      if (found) return found;
    }
    const tag = n.openingElement?.name;
    const b = tag && this.tag(tag, scope);
    return b && 'scope' in b ? { name: tag.name ?? basename(b.scope.mod.file).replace(/\.\w+$/, ''), scope: b.scope } : null;
  }

  // ---- one page ----

  private page(x: Read, all: Read[], tests: Map<string, Set<string>>): CodePage {
    const { r, p } = x;
    this.on(x);
    const start = new Map<State, unknown>();
    const before = this.before(x, all);
    const base = before?.done.sets ?? start;
    this.on(x);
    const said = (now: Map<State, unknown>, kinds: string[]) => [...new Set(p.texts.filter((t) => kinds.includes(t.kind) && this.shown(t.gates, now) === true).map((t) => this.words(t.nodes, t.scope, now)).filter((t) => t.length > 1 && t.length < 200 && !t.includes('…')))];
    const headings = said(start, ['heading']);
    const word = r.name || (r.path.split('/').filter((s) => s && !s.startsWith(':')).at(-1) ?? 'Home');
    const name = r.name || r.path !== '/' ? word.replace(/(?<=\w)(?:Page|View|Screen|Route)$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase()).replace(/ [A-Z](?=[a-z])/g, (c) => c.toLowerCase()) : 'Home';
    /** When something is on the page: from the start, once it has what goes before, or at times nobody can tell from here. */
    const when = (i: Item) => (this.shown(i.gates, start) === true && !p.aways.some((w) => w.gates && this.shown(w.gates, start) === true) ? {} : before && this.shown(i.gates, base) === true ? { before: true as const } : null);
    const from = (i: Item) => (this.shown(i.gates, start) === true ? start : base);

    const fields = p.fields.map((f) => ({ f, out: this.field(f, p) }));
    const acts = p.acts.map((a) => ({ a, done: this.press(a, from(a)) }));
    for (const { a, done } of acts) this.blame(done.rules, fields.filter(({ f }) => (a.form ? f.form === a.form : !f.form)), p, from(a));
    const out: CodeAct[] = [];
    for (const { a, done: first } of acts) {
      let done = first;
      let was = from(a);
      const opener = when(a) ? undefined : acts.find((o) => o.a !== a && when(o.a) && this.shown(a.gates, o.done.sets) === true);
      if (opener) done = this.press(a, was = opener.done.sets);
      const says = [...new Set([...done.says, ...this.appears(p, done.sets, was)])];
      // Leaving a page that needs an account, by signing out.
      const away = done.sets.size > was.size || [...done.sets].some(([k, v]) => was.get(k) !== v) ? p.aways.find((w) => w.gates?.length && this.shown(w.gates, was) !== true && this.shown(w.gates, done.sets) === true) : undefined;
      const goes = done.goes ?? away?.to;
      const hides = goes || says.length ? [] : this.appears(p, was, done.sets);
      out.push({
        name: a.name, at: a.at, ...(a.form ? { form: a.form.n } : {}), ...(a.submit ? { submit: true as const } : {}), ...(a.row ? { row: true as const } : {}), ...(a.shared ? { shared: true as const } : {}),
        ...(opener ? { after: opener.a.name, ...when(opener.a) } : when(a) ?? { sometimes: true as const }),
        ...(done.asks ? { asks: done.asks } : {}), ...(done.sends ? { sends: done.sends } : {}), ...(goes ? { goes } : {}), ...(hides.length ? { hides } : {}),
        says: says.slice(0, 5), fails: [...new Set(done.fails)].slice(0, 5), ...(done.then ? { then: done.then } : {}),
      });
    }
    for (const { f, out: o } of fields) {
      if (!f.bind || f.bind.key || f.form || !/^(?:text|search)$/.test(f.type)) continue;
      const says = this.appears(p, new Map(from(f)).set(f.bind.state, 'zzqx'), from(f))[0];
      if (says) o.tries = [{ value: 'zzqx', says }];
    }
    const files = [...p.files].map((f) => this.src.name(f));
    return {
      route: r.path, name: name.slice(0, 120), file: files[0], files: files.slice(0, 60), headings: headings.slice(0, 10),
      ...(x.example ? { example: x.example } : {}), ...(before ? { before: { route: before.x.r.path, act: before.a.name, at: before.a.at }, shows: said(base, ['heading', 'alert', 'text']).filter((t) => !said(start, ['heading', 'alert', 'text']).includes(t)).slice(0, 10) } : { shows: [] }),
      fields: fields.map(({ f, out: o }) => ({ ...o, ...(when(f) ?? {}) })).filter((f) => f.name).slice(0, 60), acts: out.filter((a) => a.name).slice(0, 80),
      links: p.links.filter((l, i) => l.name && p.links.findIndex((m) => m.name === l.name && m.to === l.to) === i).slice(0, 80)
        .map((l) => ({ name: l.name, to: l.to, at: l.at, ...(l.shared ? { shared: true as const } : {}), ...(when(l) ?? { sometimes: true as const }) })),
      ...(p.aways[0] ? { signIn: p.aways[0].to } : {}),
      tests: [...tests].filter(([, paths]) => [...paths].some((t) => fits(r.path, t))).map(([f]) => f).slice(0, 20),
    };
  }

  /** Something on another page that brings out more of this one: "Add" for a cart, signing in for an account. */
  private before(x: Read, all: Read[]): { x: Read; a: Act; done: Done } | null {
    const start = new Map<State, unknown>();
    const items: Item[] = [...x.p.acts, ...x.p.fields, ...x.p.links, ...x.p.texts];
    const away = (now: Map<State, unknown>) => x.p.aways.some((w) => w.gates && this.shown(w.gates, now) === true);
    const count = (now: Map<State, unknown>) => (away(now) ? 0 : items.filter((i) => this.shown(i.gates, now) === true).length);
    const had = count(start);
    if (!away(start) && !items.some((i) => this.shown(i.gates, start) === false)) return null;
    let best: { x: Read; a: Act; done: Done; n: number } | null = null;
    for (const o of all) {
      if (o === x) continue;
      for (const { a, done } of o.acts) {
        if (!a.name || !done.sets.size || !o.example && o.r.path.includes('/:') || this.shown(a.gates, start) === false) continue;
        const n = count(done.sets);
        // The one that needs less filled in, when two do the same.
        if (n > had && (!best || n > best.n || (n === best.n && a.form === undefined && best.a.form !== undefined))) best = { x: o, a, done, n };
      }
    }
    return best;
  }

  /** Files with tests, and the addresses they open. */
  private tested(): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    for (const f of this.src.testFiles.slice(0, 1000)) {
      const paths = [...this.src.text(f).matchAll(/\b(?:goto|visit)\(\s*(['"`])((?:https?:\/\/[^/'"`]+)?\/[^'"`]*|\/)\1/g)].map((m) => m[2].replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, '').replace(/\$\{[^}]*\}/g, 'x') || '/');
      if (paths.length) out.set(this.src.name(f), new Set(paths));
    }
    return out;
  }

  /** True or false when the code says so; null when it depends. */
  private shown(gates: Gate[], now: Map<State, unknown>): boolean | null {
    let sure: boolean | null = true;
    for (const g of gates) {
      const v = this.src.value(g.test, g.scope, now);
      if (v === UNKNOWN) sure = null;
      else if (!!v !== g.want) return false;
    }
    return sure;
  }

  /** What a page shows once states have changed that it didn't show before. */
  private appears(p: Page, sets: Map<State, unknown>, before: Map<State, unknown> = new Map()): string[] {
    if (!sets.size && !before.size) return [];
    const found = p.texts.flatMap((t) => {
      const now = this.shown(t.gates, sets);
      if (now === false) return [];
      const text = this.words(t.nodes, t.scope, sets);
      if (!text || text.length < 3 || text.includes('…')) return [];
      return this.shown(t.gates, before) === false || (now && this.shown(t.gates, before) === true && this.words(t.nodes, t.scope, before) !== text) ? [{ text, kind: t.kind }] : [];
    });
    const rank = { alert: 0, heading: 1, text: 2 };
    return found.sort((a, b) => rank[a.kind] - rank[b.kind]).map((t) => t.text.slice(0, 200)).slice(0, 3);
  }

  private field(f: Field, p: Page): CodeField {
    const name = f.name || (f.key && p.labels.get(f.key)) || f.hint;
    return { name: name.slice(0, 200), type: f.type, ...(f.required ? { required: true as const } : {}), ...(f.options?.length ? { options: f.options.slice(0, 20) } : {}), rules: f.form?.bare ? f.native.filter((r) => r.says) : f.native, good: f.type === 'checkbox' ? undefined : String(goodFor({ name, type: f.type, options: f.options })), at: f.at, ...(f.form ? { form: f.form.n } : {}) };
  }

  /** Finds the field each rule is about by trying values on it, the way a person would. */
  private blame(rules: Done['rules'], fields: { f: Field; out: CodeField }[], p: Page, base: Map<State, unknown>) {
    const bound = fields.filter((x) => x.f.bind);
    if (!bound.length) return;
    const now = (over?: Field, value?: unknown) => {
      const m = new Map(base);
      for (const { f, out } of bound) {
        const v = f === over ? value : f.type === 'checkbox' ? true : out.good;
        const { state, key } = f.bind!;
        const had = m.has(state) ? m.get(state) : state.init;
        m.set(state, key ? { ...(had && typeof had === 'object' ? had : {}), [key]: v } : v);
      }
      return m;
    };
    const breaks = (r: Done['rules'][number], m: Map<State, unknown>) => {
      const v = this.src.value(r.test, r.scope, m);
      return v !== UNKNOWN && !!v;
    };
    // Something every field takes, found by trying.
    for (const r of rules) {
      for (const { f, out } of bound) {
        if (!breaks(r, now())) break;
        const better = GOOD.find((v) => rules.filter((q) => breaks(q, now(f, v))).length < rules.filter((q) => breaks(q, now())).length);
        if (better && /^(?:text|number|tel|search)$/.test(f.type)) out.good = better;
      }
    }
    for (const r of rules) {
      if (breaks(r, now())) continue;
      for (const { f, out } of bound) {
        if (f.type === 'select' || f.type === 'radio' || f.type === 'file') continue;
        const tries = f.type === 'checkbox' ? [false] : f.type === 'number' ? ['0', '-1', '999999', ''] : [...(f.type === 'email' || /e-?mail/i.test(out.name) ? ['not-an-address'] : []), 'a', '', '0', '999999', 'Something else 1'];
        const value = tries.find((v) => breaks(r, now(f, v)));
        if (value === undefined) continue;
        const says = [...r.done.says, ...r.done.fails, ...this.appears(p, r.done.sets, base)][0];
        const rule: CodeRule = { value: typeof value === 'string' ? value : '', ...(says ? { says } : {}), at: r.at };
        // What the browser would refuse by itself is refused in the app's own words.
        out.rules = out.rules.filter((o) => o.says || o.value !== rule.value);
        if (!out.rules.some((o) => o.value === rule.value && o.says === says) && out.rules.length < 10) out.rules.push(rule);
        break;
      }
    }
  }

  // ---- what a page is made of ----

  private raw(el: Node, name: string): Node | null {
    const a = el.attributes.find((x: Node) => x.type === 'JSXAttribute' && x.name.name === name);
    return a ? (a.value === null ? { type: 'BooleanLiteral', value: true } : a.value.type === 'JSXExpressionContainer' ? a.value.expression : a.value) : null;
  }

  /** What an element is given by a name, also through `{...props}`. */
  private attr(el: Node, name: string, scope: Scope): { node: Node; scope: Scope } | null {
    for (const a of [...el.attributes].reverse()) {
      if (a.type === 'JSXAttribute' && a.name.name === name) return { node: a.value === null ? { type: 'BooleanLiteral', value: true } : a.value.type === 'JSXExpressionContainer' ? a.value.expression : a.value, scope };
      if (a.type !== 'JSXSpreadAttribute' || a.argument.type !== 'Identifier') continue;
      const b = scope.find(a.argument.name);
      const given = b && 'props' in b ? b.props.get(name) : undefined;
      if (given) return 'node' in given ? given : { node: { type: 'Fixed', bound: given }, scope };
    }
    return null;
  }

  private value(b: { node: Node; scope: Scope } | null, now?: Map<State, unknown>): unknown {
    return !b ? UNKNOWN : b.node.type === 'Fixed' ? this.src.of(b.node.bound, now) : this.src.value(b.node, b.scope, now);
  }
  private says(el: Node, scope: Scope, ...names: string[]): string {
    for (const n of names) {
      const v = this.value(this.attr(el, n, scope));
      if (typeof v === 'string' && v.trim()) return v.replace(/\s+/g, ' ').trim();
    }
    return '';
  }

  /** Where a link leads, also when only its end isn't known, as in `/login${next ? '?next=…' : ''}`. */
  private address(el: Node, scope: Scope): string {
    for (const k of ['to', 'href']) {
      const a = this.attr(el, k, scope);
      if (!a) continue;
      const v = this.value(a);
      if (typeof v === 'string') return v;
      const said = a.node.type === 'Fixed' ? null : this.path(a.node, a.scope);
      if (said && !said.includes(':')) return said;
    }
    return '';
  }

  private tag(tag: Node, scope: Scope): Bound | undefined {
    if (tag.type === 'Given') {
      const found = this.brought(tag.node);
      return found ? this.src.exported(scope.mod.file, found, 'default') : { node: tag.node, scope };
    }
    if (tag.type === 'JSXMemberExpression') return undefined;
    let b = this.src.bound(tag.name, scope);
    for (let i = 0; b && 'node' in b && i < 5; i++) {
      const n = unwrap(b.node);
      if (/Function|^Class|^Template$/.test(n.type)) return b;
      if (n.type === 'Identifier') b = this.src.bound(n.name, b.scope);
      else if (n.type === 'CallExpression') {
        // memo(Cart), forwardRef(...), observer(...), lazy(() => import('./Cart'))
        const from = this.brought(n);
        if (from) b = this.src.exported(b.scope.mod.file, from, 'default');
        else if (n.arguments[0]) b = { node: n.arguments[0], scope: b.scope };
        else return undefined;
      } else return undefined;
    }
    return b;
  }

  /** The file in `() => import('./Cart')`. */
  private brought(n: Node): string | null {
    if (!n || typeof n !== 'object') return null;
    if (n.type === 'ImportExpression') return n.source.value ?? null;
    if (n.type === 'CallExpression' && n.callee.type === 'Import') return n.arguments[0]?.value ?? null;
    if (n.type === 'CallExpression') return n.arguments.length ? this.brought(n.arguments[0]) : null;
    if (n.type === 'ArrowFunctionExpression') return this.brought(n.body);
    return null;
  }

  private component(b: Bound, props: Map<string, Bound>, p: Page, gates: Gate[], place: Place, deep = 0) {
    if (!('node' in b) || deep > 14 || p.budget-- <= 0) return;
    const mod = b.scope.mod;
    p.files.add(mod.file);
    const value = (scope: Scope) => (n: Node) => this.src.value(n, scope);
    if (b.node.type === 'Template') {
      const scope = new Scope(mod);
      for (const n of mod.body) bindStatement(n, scope, value(scope));
      props.forEach((v, k) => scope.vars.has(k) || scope.vars.set(k, v));
      this.jsx(b.node.mod.template, scope, p, gates, place, deep);
      return;
    }
    let fn = b.node;
    const scope = new Scope(mod, b.scope);
    if (/^Class/.test(fn.type)) {
      for (const m of fn.body.body) if (/Method$/.test(m.type) && m.key.name === 'render') fn = m;
    }
    const given = fn.params?.[0];
    if (given?.type === 'Identifier') scope.vars.set(given.name, { props });
    else if (given?.type === 'ObjectPattern') {
      const named = new Set<string>();
      for (const q of given.properties) {
        if (q.type === 'RestElement') scope.vars.set(q.argument.name, { props: new Map([...props].filter(([k]) => !named.has(k))) });
        else {
          named.add(q.key.name);
          const to = q.value.type === 'AssignmentPattern' ? q.value.left : q.value;
          const v = props.get(q.key.name) ?? (q.value.type === 'AssignmentPattern' ? { node: q.value.right, scope: b.scope } : { value: UNKNOWN });
          if (to.type === 'Identifier') scope.vars.set(to.name, v);
        }
      }
    }
    if (fn.body?.type !== 'BlockStatement') return this.jsx(fn.body, scope, p, gates, place, deep);
    // What effects fill in is not known when the page opens.
    for (const n of fn.body.body) bindStatement(n, scope, value(scope));
    this.effects(fn.body.body, scope, p);
    this.returns(fn.body.body, scope, p, gates, place, deep);
  }

  private returns(body: Node[], scope: Scope, p: Page, gates: Gate[], place: Place, deep: number): Gate[] {
    let now = gates;
    for (const n of body) {
      if (n.type === 'ReturnStatement') {
        this.jsx(n.argument, scope, p, now, place, deep);
        return now;
      }
      if (n.type === 'IfStatement') {
        const block = (x: Node) => (x?.type === 'BlockStatement' ? x.body : x ? [x] : []);
        this.away(n, scope, p);
        this.returns(block(n.consequent), scope, p, [...now, { test: n.test, scope, want: true }], place, deep);
        if (n.alternate) this.returns(block(n.alternate), scope, p, [...now, { test: n.test, scope, want: false }], place, deep);
        if (block(n.consequent).some((x: Node) => x.type === 'ReturnStatement')) now = [...now, { test: n.test, scope, want: false }];
      }
    }
    return now;
  }

  /** States that code fills in by itself after the page opened: from then on they can be anything. */
  private effects(body: Node[], scope: Scope, p: Page) {
    const visit = (n: Node) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach(visit);
      if (n.type === 'CallExpression') {
        const b = n.callee.type === 'Identifier' ? this.src.bound(n.callee.name, scope) : undefined;
        if (b && 'setter' in b && !/load|pending|fetching/i.test(b.setter.name)) b.setter.init = UNKNOWN;
      }
      for (const k of Object.keys(n)) if (k !== 'loc' && typeof n[k] === 'object') visit(n[k]);
    };
    for (const n of body) {
      const e = n.type === 'ExpressionStatement' ? n.expression : null;
      if (e?.type !== 'CallExpression' || !/^(?:use\w*Effect|onMounted|watch\w*|onMount)$/.test(e.callee.name ?? '')) continue;
      this.away(e, scope, p);
      visit(e.arguments[0]);
      // The function it calls to load things is often written beside it.
      for (const m of JSON.stringify(e.arguments[0], (k, v) => (k === 'loc' ? undefined : v)).matchAll(/"callee":\{[^{}]*"name":"(\w+)"/g)) {
        const b = scope.vars.get(m[1]);
        if (b && 'node' in b && /Function/.test(unwrap(b.node).type)) visit(b.node);
      }
    }
  }

  /** `if (!user) redirect('/login')`, in any of its forms. */
  private away(n: Node, scope: Scope, p: Page) {
    const visit = (m: Node) => {
      if (!m || typeof m !== 'object' || p.aways.length) return;
      if (Array.isArray(m)) return m.forEach(visit);
      if (m.type === 'CallExpression') {
        const name = m.callee.name ?? m.callee.property?.name ?? '';
        const to = /^(?:navigate|push|replace|redirect|navigateTo|goto)$/i.test(name) ? this.src.value(m.arguments[0], scope) : UNKNOWN;
        if (typeof to === 'string' && SIGN_IN.test(to)) p.aways.push({ to, gates: null });
      }
      for (const k of Object.keys(m)) if (k !== 'loc' && typeof m[k] === 'object') visit(m[k]);
    };
    visit(n);
  }

  private jsx(n: Node, scope: Scope, p: Page, gates: Gate[], place: Place, deep = 0): void {
    n = unwrap(n);
    if (!n || deep > 60 || p.budget-- <= 0) return;
    const go = (m: Node, g = gates, pl = place, s = scope) => this.jsx(m, s, p, g, pl, deep + 1);
    switch (n.type) {
      case 'Kids':
        for (const k of Array.isArray(n.list) ? n.list : []) if (k?.kids) go(k.kids, gates, { ...place, at: k.at }, k.scope);
        return;
      case 'JSXFragment': case 'JSXExpressionContainer': case 'JSXElement': break;
      case 'ArrayExpression': return n.elements.forEach((e: Node) => go(e));
      case 'LogicalExpression':
        if (n.operator === '&&') return go(n.right, [...gates, { test: n.left, scope, want: true }]);
        go(n.left);
        return go(n.right);
      case 'ConditionalExpression':
        go(n.consequent, [...gates, { test: n.test, scope, want: true }]);
        return go(n.alternate, [...gates, { test: n.test, scope, want: false }]);
      case 'Identifier': {
        const b = this.src.bound(n.name, scope);
        if (b && 'node' in b && /^JSX|^Conditional|^Logical/.test(unwrap(b.node).type)) go(b.node, gates, place, b.scope);
        else if (b && 'value' in b && Array.isArray(b.value) && b.value[0]?.kids) for (const k of b.value) go(k.kids, gates, { ...place, at: k.at }, k.scope);
        return;
      }
      case 'MemberExpression': {
        // `props.children`
        const b = n.object.type === 'Identifier' ? scope.find(n.object.name) : undefined;
        const given = b && 'props' in b ? b.props.get(n.property.name) : undefined;
        if (given && 'value' in given && Array.isArray(given.value)) for (const k of given.value) if (k?.kids) go(k.kids, gates, { ...place, at: k.at }, k.scope);
        if (given && 'node' in given) go(given.node, gates, place, given.scope);
        return;
      }
      case 'CallExpression': case 'OptionalCallExpression': {
        const c = n.callee;
        const fn = n.arguments.find((a: Node) => /Function/.test(a.type));
        if (fn && /^(?:map|flatMap)$/.test(c.property?.name ?? '')) {
          const list = this.src.value(c.object, scope);
          // The first of them stands for all, whatever is in the list at that moment. Links are all there, as in a menu.
          const some = { test: { type: 'MemberExpression', object: c.object, property: { type: 'Identifier', name: 'length' }, computed: false }, scope, want: true };
          for (let i = 0; i < Math.min(12, Array.isArray(list) ? Math.max(1, list.length) : 1); i++) {
            const inner = new Scope(scope.mod, scope);
            const one = { type: 'MemberExpression', object: c.object, property: { type: 'NumericLiteral', value: i }, computed: true };
            const each = fn.params[0];
            if (each?.type === 'Identifier') inner.vars.set(each.name, { node: one, scope });
            else for (const q of each?.properties ?? []) {
              const to = q.value?.name ?? q.value?.left?.name;
              if (to) inner.vars.set(to, { node: { type: 'MemberExpression', object: one, property: q.key, computed: false }, scope });
            }
            if (fn.params[1]?.type === 'Identifier') inner.vars.set(fn.params[1].name, { value: i });
            this.bodyOf(fn, inner, p, [...gates, some], { ...place, row: place.row || !Array.isArray(list) || list.length !== 1, nth: place.nth || i }, deep + 1);
          }
          return;
        }
        const f = this.fn(c, scope);
        if (f) this.bodyOf(f.node, new Scope(f.scope.mod, f.scope), p, gates, { ...place, at: undefined }, deep + 1);
        return;
      }
      default:
        if (/Function/.test(n.type)) this.bodyOf(n, new Scope(scope.mod, scope), p, gates, place, deep + 1);
        return;
    }
    if (n.type === 'JSXExpressionContainer') return go(n.expression);
    if (n.type === 'JSXFragment') return n.children.forEach((c: Node) => go(c));

    const el = n.openingElement;
    if (!n.children.length) {
      const given = this.attr(el, 'children', scope);
      if (given) n = { ...n, children: [given.node.type === 'Fixed' ? { type: 'Kids', list: given.node.bound.value } : given.node] };
    }
    const tag: string = el.name.type === 'JSXMemberExpression' ? `${el.name.object.name}.${el.name.property.name}` : el.name.name ?? '';
    const here = this.at(n, scope);
    const base = { gates, at: place.at ?? here };
    if (el.name.type !== 'Given' && /^[a-z]/.test(tag) && !tag.includes('.')) return this.html(n, tag, scope, p, gates, place, deep);

    if (/^(?:Outlet|RouterView|router-view|NuxtPage|slot)$/i.test(tag) || tag === 'Routes' || tag === 'Switch') return place.outlet?.();
    if (tag === 'Navigate' || tag === 'Redirect') {
      const to = this.says(el, scope, 'to');
      if (SIGN_IN.test(to)) p.aways.push({ to, gates });
      return;
    }
    // `const Comp = asChild ? Slot : 'button'`
    const plain = el.name.type === 'JSXIdentifier' ? this.src.value({ type: 'Identifier', name: tag }, scope) : UNKNOWN;
    if (typeof plain === 'string' || /^Label(?:Primitive)?(?:\.Root)?$/.test(tag) && !this.tag(el.name, scope)) return this.html(n, typeof plain === 'string' ? plain : 'label', scope, p, gates, place, deep);
    const b = this.tag(el.name, scope);
    const link = this.address(el, scope);
    if (link && !(b && 'node' in b && !/Link$/.test(tag))) return this.link(n, link, scope, p, base, place);
    if (b && 'node' in b) {
      const props = new Map<string, Bound>();
      for (const a of el.attributes) {
        if (a.type === 'JSXAttribute') {
          const v = this.attr(el, a.name.name, scope)!;
          props.set(a.name.name, this.pass(v.node, v.scope));
        } else if (a.argument?.type === 'Identifier') {
          const more = scope.find(a.argument.name);
          if (more && 'props' in more) more.props.forEach((v, k) => props.set(k, v));
        }
      }
      const kids = n.children.filter((c: Node) => c.type !== 'JSXText' || c.value.trim());
      if (kids.length) props.set('children', { value: kids.map((k: Node) => ({ kids: k, scope, at: place.at })) });
      // What a button of the app's own is called is written where it is used.
      if (this.says(el, scope, 'label', 'placeholder', 'aria-label', 'title') || (kids.length && !n.children.some((c: Node) => c.type === 'JSXElement' || /Function|^JSX/.test(c.expression?.type ?? '')))) place = { ...place, at: base.at };
      // A Vue or Svelte component puts them where its slot is.
      return this.component(b, props, p, gates, b.node.type === 'Template' && kids.length ? { ...place, outlet: () => kids.forEach((k: Node) => go(k)) } : place, deep + 1);
    }
    // A component of a library: known by its name and what it is given.
    const press = this.attr(el, 'onClick', scope) ?? this.attr(el, 'onPress', scope);
    if (/(?:Button|Btn|Fab|MenuItem|Tab|Chip)$/.test(tag) || press) this.act(n, scope, p, base, place, press, this.says(el, scope, 'type') === 'submit');
    else if (/(?:Input|Field|TextArea|Textarea|Select|Checkbox|Switch|Radio|Picker|Autocomplete|Slider)$/.test(tag) && el.attributes.length) {
      const type = this.says(el, scope, 'type') || (/Select|Autocomplete/.test(tag) ? 'select' : /Checkbox|Switch/.test(tag) ? 'checkbox' : /Radio/.test(tag) ? 'radio' : /Password/.test(tag) ? 'password' : 'text');
      this.input(n, type, scope, p, base, place);
    } else {
      const form = tag === 'Form' || /\bForm$/.test(tag) ? { ...place, form: { n: ++p.forms, run: this.attr(el, 'onSubmit', scope) ?? this.attr(el, 'onFinish', scope) ?? undefined } } : place;
      // Its title is a heading more often than not: <Alert title>, <Modal title>.
      const title = this.attr(el, 'title', scope) ?? this.attr(el, 'heading', scope);
      const open = this.attr(el, 'open', scope) ?? this.attr(el, 'isOpen', scope) ?? this.attr(el, 'visible', scope);
      const inside = open ? [...gates, { test: open.node, scope: open.scope, want: true }] : gates;
      if (title && title.node.type !== 'Fixed') p.texts.push({ ...base, gates: inside, kind: 'heading', nodes: [title.node], scope: title.scope });
      if (/Title|Heading|Header$/.test(tag) && !/Card|Page/.test(tag)) p.texts.push({ ...base, gates: inside, kind: 'heading', nodes: n.children, scope });
      else if (/Alert|Error|Message|Toast|Description|Text|Typography/.test(tag)) p.texts.push({ ...base, gates: inside, kind: /Alert|Error|Message|Toast/.test(tag) ? 'alert' : 'text', nodes: n.children, scope });
      for (const a of el.attributes) if (a.value?.type === 'JSXExpressionContainer' && /^JSX(?:Element|Fragment)$/.test(a.value.expression.type)) go(a.value.expression, inside, form);
      n.children.forEach((c: Node) => go(c, inside, form));
    }
  }

  private bodyOf(fn: Node, scope: Scope, p: Page, gates: Gate[], place: Place, deep: number) {
    if (fn.body?.type !== 'BlockStatement') return this.jsx(fn.body, scope, p, gates, place, deep);
    for (const s of fn.body.body) bindStatement(s, scope, (n) => this.src.value(n, scope));
    this.returns(fn.body.body, scope, p, gates, place, deep);
  }

  /** A prop as it is handed on; a name is followed now, so it means the same inside. */
  private pass(n: Node, scope: Scope): Bound {
    if (n.type === 'Fixed') return n.bound;
    if (n.type === 'Identifier') return this.src.bound(n.name, scope) ?? { node: n, scope };
    if (n.type === 'JSXElement') return { value: [{ kids: n, scope }] };
    return { node: n, scope };
  }

  /** The words in some nodes, with … for what isn't known. */
  private words(nodes: Node[], scope: Scope, now: Map<State, unknown>, deep = 0): string {
    if (deep > 12) return '';
    const one = (n: Node, s: Scope): string => {
      n = unwrap(n);
      if (!n) return '';
      if (n.type === 'Kids') return (Array.isArray(n.list) ? n.list : []).map((k: Node) => one(k.kids, k.scope)).join('');
      if (n.type === 'JSXText') return n.value.replace(/\s*\n\s*/g, ' ');
      if (n.type === 'JSXExpressionContainer') return one(n.expression, s);
      if (n.type === 'JSXEmptyExpression') return '';
      if (n.type === 'JSXFragment') return this.words(n.children, s, now, deep + 1);
      if (n.type === 'JSXElement') {
        const tag = n.openingElement.name.name ?? '';
        if (/^(?:svg|img|style)$|Icon$|Spinner$/.test(tag) || this.says(n.openingElement, s, 'aria-hidden') || this.value(this.attr(n.openingElement, 'aria-hidden', s)) === true) return '';
        return this.words(n.children, s, now, deep + 1);
      }
      if (n.type === 'LogicalExpression' && n.operator === '&&') {
        const t = this.src.value(n.left, s, now);
        return t === UNKNOWN ? '' : t ? one(n.right, s) : '';
      }
      if (n.type === 'ConditionalExpression') {
        const t = this.src.value(n.test, s, now);
        return t === UNKNOWN ? '…' : one(t ? n.consequent : n.alternate, s);
      }
      const child = n.type === 'Identifier' ? this.src.bound(n.name, s) : n.type === 'MemberExpression' && n.object.type === 'Identifier' && n.property.name === 'children' ? (() => {
        const b = s.find(n.object.name);
        return b && 'props' in b ? b.props.get('children') : undefined;
      })() : undefined;
      if (child && 'value' in child && Array.isArray(child.value) && child.value[0]?.kids) return child.value.map((k: Node) => one(k.kids, k.scope)).join('');
      if (n.type === 'Fixed') return String(this.src.of(n.bound, now) ?? '');
      const v = this.src.value(n, s, now);
      return typeof v === 'string' || typeof v === 'number' ? String(v) : v === null || v === undefined || typeof v === 'boolean' ? '' : '…';
    };
    return nodes.map((n) => one(n, scope)).join('').replace(/\s+/g, ' ').trim();
  }

  private html(n: Node, tag: string, scope: Scope, p: Page, gates: Gate[], place: Place, deep: number) {
    const el = n.openingElement;
    const base = { gates, at: place.at ?? this.at(n, scope) };
    const go = (pl: Place) => n.children.forEach((c: Node) => this.jsx(c, scope, p, gates, pl, deep + 1));
    const type = this.says(el, scope, 'type').toLowerCase();
    const press = this.attr(el, 'onClick', scope);
    if (/^(?:script|style|svg|head|option)$/.test(tag)) return;
    if (tag === 'form') {
      const action = this.attr(el, 'onSubmit', scope) ?? this.attr(el, 'action', scope);
      return go({ ...place, form: { n: ++p.forms, bare: this.value(this.attr(el, 'noValidate', scope) ?? this.attr(el, 'novalidate', scope)) === true, run: action?.node.type === 'StringLiteral' ? undefined : action ?? undefined } });
    }
    if (tag === 'button' || (tag === 'input' && /^(?:submit|button)$/.test(type)) || this.says(el, scope, 'role') === 'button' || tag === 'summary') {
      return this.act(n, scope, p, base, place, press, tag === 'button' ? type !== 'button' && type !== 'reset' && !!place.form : type === 'submit');
    }
    if (/^(?:input|select|textarea)$/.test(tag)) {
      if (type !== 'hidden') this.input(n, tag === 'input' ? type || 'text' : tag === 'select' ? 'select' : 'text', scope, p, base, place);
      return;
    }
    if (tag === 'a') {
      const to = this.address(el, scope);
      if (to && !(press && to === '#')) return this.link(n, to, scope, p, base, place);
      if (press) return this.act(n, scope, p, base, place, press, false);
    }
    if (tag === 'label') {
      const label = this.words(n.children.filter((c: Node) => c.type !== 'JSXElement' || !this.holdsField(c)), scope, new Map()).replace(/\s*[*:]$/, '');
      const id = this.says(el, scope, 'htmlFor', 'for');
      if (id && label && !p.labels.has(id)) p.labels.set(id, label);
      return go({ ...place, label: label && !label.includes('…') ? label : place.label });
    }
    const role = this.says(el, scope, 'role');
    if (/^h[1-6]$/.test(tag) || tag === 'legend') p.texts.push({ ...base, kind: 'heading', nodes: n.children, scope });
    else {
      const own = n.children.filter((c: Node) => c.type === 'JSXText' || c.type === 'JSXExpressionContainer' || /^(?:b|strong|em|i|span|a|code)$/.test(c.openingElement?.name.name ?? ''));
      if (own.some((c: Node) => c.type !== 'JSXElement' && (c.type !== 'JSXText' || c.value.trim()) && !this.elements(c))) {
        p.texts.push({ ...base, kind: /alert|status/.test(role) || this.attr(el, 'aria-live', scope) ? 'alert' : 'text', nodes: own, scope });
      }
    }
    go(place);
  }

  /** An expression that shows elements, not words. */
  private elements(c: Node): boolean {
    const e = c.expression;
    if (!e) return false;
    const last = e.type === 'LogicalExpression' ? e.right : e.type === 'ConditionalExpression' ? e.consequent : e;
    return /^JSX(?:Element|Fragment|EmptyExpression)$/.test(last.type) || (last.type === 'CallExpression' && last.callee.property?.name === 'map');
  }
  private holdsField(n: Node): boolean {
    return /^(?:input|select|textarea)$|(?:Input|Field|Select|Checkbox)$/.test(n.openingElement?.name.name ?? '') || (n.children ?? []).some((c: Node) => this.holdsField(c));
  }

  private link(n: Node, to: string, scope: Scope, p: Page, base: Item, place: Place) {
    const name = this.says(n.openingElement, scope, 'aria-label') || this.words(n.children, scope, new Map());
    const path = to.replace(/^\.\//, '/');
    if (!path.startsWith('/') || path.startsWith('//') || !name || name.length > 120) return;
    p.links.push({ ...base, name: name.includes('…') ? '' : name, to: path.replace(/#.*$/, '') || '/', shared: !!place.shared });
  }

  private act(n: Node, scope: Scope, p: Page, base: Item, place: Place, press: { node: Node; scope: Scope } | null, submit: boolean) {
    const el = n.openingElement;
    const names = { nodes: n.children, scope };
    const name = this.says(el, scope, 'aria-label') || this.words(n.children, scope, new Map()) || this.says(el, scope, 'value', 'label', 'title');
    if (!name || name.length > 120 || place.nth || (place.shared && !press)) return;
    p.acts.push({
      ...base, name: name.includes('…') ? '' : name, names, scope, submit, row: !!place.row, shared: !!place.shared, form: place.form,
      run: [...(press ? [press] : []), ...(submit && place.form?.run ? [place.form.run] : [])],
    });
  }

  private input(n: Node, type: string, scope: Scope, p: Page, base: Item, place: Place) {
    if (place.nth) return;
    const el = n.openingElement;
    const given = (k: string) => this.attr(el, k, scope);
    const key = this.says(el, scope, 'id', 'name');
    const native: CodeRule[] = [];
    let named = this.says(el, scope, 'name');
    let required = !!given('required') && this.value(given('required')) !== false;
    // {...register('email', { required: 'Enter your email' })}
    for (const a of el.attributes) {
      let c = a.type === 'JSXSpreadAttribute' ? unwrap(a.argument) : null;
      const b = c?.type === 'Identifier' ? scope.find(c.name) : undefined;
      if (b && 'node' in b) c = unwrap(b.node);
      if (c?.type !== 'CallExpression' || !/register|field|getInputProps/i.test(c.callee.name ?? c.callee.property?.name ?? '')) continue;
      const k = this.src.value(c.arguments[0], scope);
      if (typeof k === 'string') named ||= k;
      const rules = c.arguments[1]?.type === 'ObjectExpression' ? c.arguments[1].properties : [];
      for (const r of rules) {
        const v = this.src.value(r.value, scope);
        const rule = v && typeof v === 'object' ? v as { value?: unknown; message?: unknown } : { value: v, message: r.key.name === 'required' ? v : undefined };
        const value = breaks(r.key.name, rule.value);
        if (r.key.name === 'required' && v !== UNKNOWN && v) required = true;
        if (value !== null) native.push({ value, ...(typeof rule.message === 'string' ? { says: rule.message } : {}), at: this.at(r, scope) });
      }
    }
    for (const r of this.schema(named, scope)) {
      native.push(r);
      if (r.value === '') required = true;
    }
    const said = native.some((r) => r.value === '');
    if (required && !said && type !== 'checkbox' && type !== 'radio' && type !== 'select') native.push({ value: '', at: base.at });
    if (type === 'email' && !native.some((r) => r.value === 'not-an-address') && place.form) native.push({ value: 'not-an-address', at: base.at });
    const options = n.children.flatMap((c: Node) => this.options(c, scope));
    const bound = this.bindOf(given('value') ?? given('checked') ?? given('modelValue'));
    p.fields.push({
      ...base, name: place.label || this.says(el, scope, 'aria-label', 'label'), hint: this.says(el, scope, 'placeholder'), type, key: key || named, required, native, options, bind: bound ?? undefined, form: place.form,
    });
  }

  private options(c: Node, scope: Scope): string[] {
    if (c.type === 'JSXElement') return c.openingElement.name.name === 'option' ? [this.words(c.children, scope, new Map())].filter((w) => w && !w.includes('…')) : c.children.flatMap((x: Node) => this.options(x, scope));
    const e = c.expression;
    if (e?.type !== 'CallExpression' || e.callee.property?.name !== 'map') return [];
    const list = this.src.value(e.callee.object, scope);
    const fn = e.arguments[0];
    if (!Array.isArray(list) || !fn) return [];
    return list.slice(0, 20).flatMap((v) => {
      const inner = new Scope(scope.mod, scope);
      bindValue(fn.params?.[0], v, inner);
      return fn.body?.type === 'JSXElement' ? this.options(fn.body, inner) : [];
    });
  }

  private bindOf(b: { node: Node; scope: Scope } | null): { state: State; key?: string } | null {
    if (!b) return null;
    if (b.node.type === 'Fixed') return 'state' in b.node.bound ? { state: b.node.bound.state } : null;
    const n = unwrap(b.node);
    const name = n.type === 'Identifier' ? n.name : n.type === 'MemberExpression' && n.object.type === 'Identifier' ? n.object.name : '';
    const found = name && this.src.bound(name, b.scope);
    if (found && 'node' in found && found.node !== n && /Identifier|MemberExpression/.test(found.node.type)) return this.bindOf(found);
    return found && 'state' in found ? { state: found.state, ...(n.type === 'MemberExpression' && n.property.name !== 'value' ? { key: n.property.name } : {}) } : null;
  }

  /** What a zod or yup schema in the same file, or one it brings in, says about a field. */
  private schema(key: string, scope: Scope): CodeRule[] {
    if (!key) return [];
    const { mod } = scope;
    const text = this.src.text(mod.file);
    if (!/Resolver|safeParse|\.parse\(|validationSchema/.test(text)) return [];
    const out: CodeRule[] = [];
    const names = [...mod.scope.vars.keys(), ...mod.imports.keys()].filter((k) => /schema|valid/i.test(k));
    for (const name of names) {
      const b = this.src.bound(name, mod.scope);
      if (!b || !('node' in b)) continue;
      let call = unwrap(b.node);
      // z.object({...}).refine(...) and yup.object().shape({...})
      while (call?.type === 'CallExpression' && call.arguments[0]?.type !== 'ObjectExpression') call = call.callee.object;
      const field = call?.type === 'CallExpression' ? call.arguments[0].properties.find((x: Node) => x.key?.name === key)?.value : null;
      for (let c = field; c?.type === 'CallExpression'; c = c.callee.object) {
        const args = c.arguments.map((a: Node) => this.src.value(a, b.scope));
        const says = args.map((a: unknown) => (a && typeof a === 'object' ? (a as { message?: unknown }).message : a)).find((a: unknown) => typeof a === 'string');
        const value = breaks(c.callee.property?.name ?? '', args[0]);
        if (value !== null) out.unshift({ value, ...(says ? { says: says as string } : {}), at: this.at(c.callee.property, b.scope) });
      }
    }
    return out.slice(0, 5);
  }

  // ---- what pressing something does ----

  private press(a: Act, base?: Map<State, unknown>): Done {
    const done = nothing(base);
    for (const r of a.run) {
      if (r.node.type === 'Fixed') continue;
      const f = this.fn(r.node, r.scope);
      if (f) this.run(f.node, f.scope, done, 'ok', 0);
    }
    return done;
  }

  /** The function a name, a prop or `handleSubmit(save)` stands for. */
  private fn(n: Node, scope: Scope, deep = 0): { node: Node; scope: Scope } | null {
    n = unwrap(n);
    if (!n || deep > 8) return null;
    if (/Function/.test(n.type)) return { node: n, scope };
    if (n.type === 'Identifier') {
      const b = this.src.bound(n.name, scope);
      // `children(form)`
      if (b && 'value' in b && Array.isArray(b.value) && b.value[0]?.kids?.expression) return this.fn(b.value[0].kids.expression, b.value[0].scope, deep + 1);
      return b && 'node' in b ? this.fn(b.node, b.scope, deep + 1) : null;
    }
    if (n.type === 'MemberExpression' && n.object.type === 'Identifier') {
      const b = scope.find(n.object.name);
      const given = b && 'props' in b ? b.props.get(n.property.name) : undefined;
      if (given && 'node' in given) return this.fn(given.node, given.scope, deep + 1);
      if (n.property.name === 'mutate' || n.property.name === 'mutateAsync') return this.mutation(n.object, scope);
      return null;
    }
    if (n.type === 'CallExpression') {
      for (const a of n.arguments) {
        const f = /Function|Identifier/.test(a.type) ? this.fn(a, scope, deep + 1) : null;
        if (f) return f;
      }
    }
    return null;
  }

  /** `useMutation({ mutationFn, onSuccess, onError })`, as one function that does them in turn. */
  private mutation(n: Node, scope: Scope): { node: Node; scope: Scope } | null {
    const b = this.src.bound(n.name, scope);
    const call = b && 'node' in b ? unwrap(b.node) : null;
    const o = call?.type === 'CallExpression' ? call.arguments.find((a: Node) => a.type === 'ObjectExpression') : null;
    if (!o || !b || !('scope' in b)) return null;
    const get = (k: string) => o.properties.find((x: Node) => x.key?.name === k);
    const call0 = (f: Node) => ({ type: 'ExpressionStatement', expression: { type: 'CallExpression', callee: f.type === 'ObjectMethod' ? { ...f, type: 'FunctionExpression' } : f.value, arguments: [], loc: f.loc } });
    const body = [...(get('mutationFn') ? [call0(get('mutationFn'))] : []), ...(get('onSuccess') ? [call0(get('onSuccess'))] : [])];
    const wrong = get('onError');
    return { node: { type: 'ArrowFunctionExpression', params: [], body: { type: 'BlockStatement', body: wrong ? [{ type: 'TryStatement', block: { body }, handler: { body: { body: [call0(wrong)] } } }] : body } }, scope: b.scope };
  }

  private run(fn: Node, up: Scope, done: Done, mode: Mode, deep: number, args: unknown[] = []) {
    if (deep > 5) return;
    const scope = new Scope(up.mod, up);
    fn.params?.forEach((q: Node, i: number) => bindValue(q, i in args || q.type === 'AssignmentPattern' ? this.src.given(q, args[i], up) : UNKNOWN, scope));
    if (fn.body?.type !== 'BlockStatement') return this.act1(fn.body, scope, done, mode, deep);
    for (const s of fn.body.body) bindStatement(s, scope);
    this.steps(fn.body.body, scope, done, mode, deep);
  }

  private steps(body: Node[], scope: Scope, done: Done, mode: Mode, deep: number): void {
    const block = (x: Node): Node[] => (x?.type === 'BlockStatement' ? x.body : x ? [x] : []);
    const ends = (x: Node) => block(x).some((s) => s.type === 'ReturnStatement' || s.type === 'ThrowStatement');
    for (const s of body) {
      if (s.type === 'IfStatement') {
        const asked = this.question(s.test, scope);
        if (asked) {
          if (mode === 'ok') done.asks ??= asked.says;
          // `if (!confirm(…)) return` goes on below; `if (confirm(…)) { … }` goes on inside.
          if (!asked.not) this.steps(block(s.consequent), scope, done, mode, deep);
          continue;
        }
        const went = this.went(s.test, scope);
        if (went !== null) {
          this.steps(block(s.consequent), scope, done, went ? mode : 'fail', deep);
          if (s.alternate) this.steps(block(s.alternate), scope, done, went ? 'fail' : mode, deep);
          continue;
        }
        if (ends(s.consequent) && mode === 'ok' && !s.alternate) {
          const no = nothing(done.sets);
          this.steps(block(s.consequent), scope, no, 'ok', deep);
          done.rules.push({ test: s.test, scope, done: no, at: this.at(s, scope) });
          continue;
        }
        const v = this.src.value(s.test, scope);
        for (const [part, is] of [[s.consequent, true], [s.alternate, false]] as const) {
          if (!part || (v !== UNKNOWN && !!v !== is && !this.usesState(s.test, scope))) continue;
          const no = nothing();
          this.steps(block(part), scope, no, 'maybe', deep);
          if (is && no.says.length + no.sets.size) done.rules.push({ test: s.test, scope, done: no, at: this.at(s, scope) });
          done.sends ??= no.sends;
        }
      } else if (s.type === 'TryStatement') {
        this.steps(s.block.body, scope, done, mode, deep);
        if (s.handler) this.steps(s.handler.body.body, scope, done, 'fail', deep);
        if (s.finalizer) this.steps(s.finalizer.body, scope, done, mode, deep);
      } else if (s.type === 'ExpressionStatement') this.act1(s.expression, scope, done, mode, deep);
      else if (s.type === 'ReturnStatement') return void (s.argument && this.act1(s.argument, scope, done, mode, deep));
      else if (s.type === 'VariableDeclaration') for (const d of s.declarations) if (d.init && !/Function/.test(d.init.type)) this.act1(d.init, scope, done, mode, deep);
      if (/^For|^While/.test(s.type)) this.steps(block(s.body), scope, done, mode, deep);
    }
  }

  private usesState(n: Node, scope: Scope): boolean {
    if (!n || typeof n !== 'object') return false;
    if (n.type === 'Identifier') {
      const b = this.src.bound(n.name, scope);
      return !!b && 'state' in b;
    }
    return Object.keys(n).some((k) => k !== 'loc' && typeof n[k] === 'object' && this.usesState(n[k], scope));
  }

  /** `!confirm('Sure?')`, and what it asks. */
  private question(n: Node, scope: Scope): { says: string; not: boolean } | null {
    const not = n.type === 'UnaryExpression' && n.operator === '!';
    const c = unwrap(not ? n.argument : n);
    if (c?.type !== 'CallExpression' || (c.callee.name ?? (c.callee.object?.name === 'window' ? c.callee.property.name : '')) !== 'confirm') return null;
    const says = this.src.value(c.arguments[0], scope);
    return { says: typeof says === 'string' ? says.slice(0, 200) : 'a question', not };
  }

  /** Whether a test asks if a request went well: true for `res.ok`, false for `!res.ok` and `error`. */
  private went(n: Node, scope: Scope): boolean | null {
    n = unwrap(n);
    if (n.type === 'UnaryExpression' && n.operator === '!') {
      const v = this.went(n.argument, scope);
      return v === null ? null : !v;
    }
    const name = n.type === 'Identifier' ? n.name : /MemberExpression/.test(n.type) ? n.property.name : n.type === 'BinaryExpression' ? n.left.property?.name ?? n.left.name : '';
    const b = n.type === 'Identifier' ? this.src.bound(n.name, scope) : undefined;
    if (b && 'state' in b) return null;
    if (/^(?:ok|success|succeeded|isSuccess)$/i.test(name)) return true;
    if (/^(?:error|err|isError|failed)$/i.test(name) && n.type !== 'BinaryExpression') return false;
    if (/^(?:status|statusCode)$/.test(name) && n.type === 'BinaryExpression') {
      const v = this.src.value(n.right, scope);
      return typeof v !== 'number' ? null : (v < 400) === /^={2,3}$|^</.test(n.operator);
    }
    return null;
  }

  /** What one expression does. */
  private act1(n: Node, scope: Scope, done: Done, mode: Mode, deep: number): void {
    n = unwrap(n);
    if (!n || typeof n !== 'object') return;
    const go = (m: Node, how = mode) => this.act1(m, scope, done, how, deep);
    if (n.type === 'UnaryExpression') return go(n.argument);
    if (n.type === 'SequenceExpression') return n.expressions.forEach((e: Node) => go(e));
    if (n.type === 'ConditionalExpression' || n.type === 'LogicalExpression') {
      go(n.left ?? n.test, mode);
      for (const m of [n.right, n.consequent, n.alternate]) if (m) go(m, 'maybe');
      return;
    }
    if (n.type === 'AssignmentExpression') {
      const to = n.left;
      if (/^(?:window\.)?location(?:\.href)?$/.test(dotted(to))) return this.goes(n.right, scope, done, mode, n);
      const root = to.type === 'MemberExpression' ? to.object : to;
      const b = root?.type === 'Identifier' ? this.src.bound(root.name, scope) : undefined;
      if (b && 'state' in b) this.set(b.state, to.type === 'MemberExpression' && to.property.name !== 'value' ? { ...(b.state.init as object), [to.property.name]: this.src.value(n.right, scope) } : this.src.value(n.right, scope), done, mode, n, scope);
      return go(n.right);
    }
    if (n.type !== 'CallExpression' && n.type !== 'OptionalCallExpression') return;
    const c = n.callee;
    const called = dotted(c);
    const last = called.split('.').at(-1)!;
    const args: Node[] = n.arguments;
    const b = c.type === 'Identifier' ? this.src.bound(c.name, scope) : undefined;
    if (b && 'setter' in b) {
      const a = args[0];
      const v = a && /Function/.test(a.type) ? this.src.apply(a, scope, [done.sets.has(b.setter) ? done.sets.get(b.setter) : b.setter.init], done.sets, 0) : a ? this.src.value(a, scope, done.sets) : undefined;
      return this.set(b.setter, v, done, mode, n, scope);
    }
    if (/^(?:navigate|navigateTo|redirect|goto)$/.test(last) || (/^(?:push|replace)$/.test(last) && /router|history|navigation/i.test(called)) || /location\.(?:assign|replace)$/.test(called)) return this.goes(args[0], scope, done, mode, n);
    if (/(?:^|\.)(?:toast|notify|snackbar|enqueueSnackbar|showToast|addToast|notification|message)(?:\.(?:success|error|info|warning|warn|open|show|add|create))?$/i.test(called)) {
      const v = args.map((a) => this.src.value(a, scope)).flatMap((x) => (x && typeof x === 'object' ? [(x as Record<string, unknown>).title, (x as Record<string, unknown>).message, (x as Record<string, unknown>).description] : [x])).find((x) => typeof x === 'string');
      if (typeof v === 'string') this.say(v, done, mode, n, scope, /error|warn/i.test(last));
      return;
    }
    if (/^(?:fetch|\$fetch|axios|request)$/.test(called) || (/^(?:get|post|put|patch|delete)$/.test(last) && args[0])) {
      const url = this.path(args[0], scope);
      const o = args[1]?.type === 'ObjectExpression' ? this.src.value(args[1], scope) as Record<string, unknown> : {};
      const how = /^(?:get|post|put|patch|delete)$/.test(last) ? last.toUpperCase() : typeof o.method === 'string' ? o.method.toUpperCase() : 'GET';
      if (url && mode !== 'fail') done.sends ??= `${how} ${url}`.slice(0, 200);
    }
    if (c.type === 'MemberExpression' && ['then', 'catch', 'finally'].includes(last)) {
      go(c.object);
      const f = args[0] && this.fn(args[0], scope);
      if (f) this.run(f.node, f.scope, done, last === 'catch' ? 'fail' : mode, deep + 1);
      return;
    }
    if (/^(?:setTimeout|startTransition|queueMicrotask|flushSync|nextTick)$/.test(last)) {
      const f = args[0] && this.fn(args[0], scope);
      const wait = args[1] ? this.src.value(args[1], scope) : 0;
      // What comes much later is gone from what a person sees next.
      if (f && (typeof wait !== 'number' || wait < 3000)) this.run(f.node, f.scope, done, last === 'setTimeout' ? 'maybe' : mode, deep + 1);
      return;
    }
    for (const a of args) if (a.type === 'CallExpression' || a.type === 'AwaitExpression') go(a);
    const f = c.type === 'Identifier' || c.type === 'MemberExpression' ? this.fn(c, scope) : /Function/.test(c.type) ? { node: c, scope } : null;
    if (f) this.run(f.node, f.scope, done, mode, deep + 1, args.map((a) => this.src.value(a, scope)));
    // mutate(values, { onSuccess, onError })
    for (const o of args) {
      if (o.type !== 'ObjectExpression') continue;
      for (const q of o.properties) {
        const how: Mode | null = q.key?.name === 'onSuccess' ? mode : q.key?.name === 'onError' ? 'fail' : null;
        const g = how && this.fn(q.type === 'ObjectMethod' ? { ...q, type: 'FunctionExpression' } : q.value, scope);
        if (g) this.run(g.node, g.scope, done, how, deep + 1);
      }
    }
  }

  private path(n: Node, scope: Scope): string | null {
    const v = n && this.src.value(n, scope);
    if (typeof v === 'string') return v.startsWith('/') || /^https?:/.test(v) ? v : null;
    if (n?.type === 'CallExpression') {
      const f = this.src.written(n.callee, scope);
      if (f && /Function/.test(f.node.type) && f.node.body.type === 'TemplateLiteral') {
        const inner = new Scope(f.scope.mod, f.scope);
        f.node.params.forEach((q: Node, i: number) => bindValue(q, n.arguments[i] ? this.src.value(n.arguments[i], scope) : undefined, inner));
        return this.path(f.node.body, inner);
      }
    }
    if (n?.type !== 'TemplateLiteral') return null;
    const s = n.quasis.map((q: Node, i: number) => {
      const e = n.expressions[i];
      const known = e ? (e.type === 'ConditionalExpression' && e.alternate.value === '' && this.src.value(e.test, scope) === UNKNOWN ? '' : this.src.value(e, scope)) : '';
      return q.value.cooked + (e ? (typeof known === 'string' || typeof known === 'number' ? known : `:${e.property?.name ?? e.name ?? 'id'}`) : '');
    }).join('').replace(/^:\w+(?=\/)/, '');
    return s.startsWith('/') ? s : null;
  }

  private goes(n: Node, scope: Scope, done: Done, mode: Mode, where: Node) {
    const to = this.path(n, scope);
    if (!to || mode !== 'ok') return;
    done.goes ??= to.replace(/[?#].*$/, '');
    done.then ??= this.at(where, scope);
  }
  private set(state: State, v: unknown, done: Done, mode: Mode, where: Node, scope: Scope) {
    if (mode === 'fail') {
      if (typeof v === 'string' && v) done.fails.push(v.slice(0, 200));
      return;
    }
    // Something was put there, whatever it is.
    done.sets.set(state, v === UNKNOWN && where.arguments?.[0] && /New|Object|Identifier|Await|Call/.test(where.arguments[0].type) && (state.init === null || state.init === undefined) ? { } : v);
    if (mode === 'ok' && !BUSY.test(state.name)) done.then ??= this.at(where, scope);
  }
  private say(text: string, done: Done, mode: Mode, where: Node, scope: Scope, bad: boolean) {
    const words = text.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!words) return;
    if (mode === 'fail') return void done.fails.push(words);
    done.says.push(words);
    if (mode === 'ok' && !bad) done.then ??= this.at(where, scope);
  }
}
const BUSY = /load|pending|busy|submitting|saving|sending/i;

const dotted = (n: Node): string => (!n ? '' : n.type === 'Identifier' ? n.name : /MemberExpression/.test(n.type) ? `${dotted(n.object)}.${n.property?.name ?? ''}` : '');

/** A value that breaks a rule known by its name, as in zod, yup and react-hook-form; null when none is sure to. */
function breaks(rule: string, limit: unknown): string | null {
  switch (rule) {
    case 'required': case 'nonempty': case 'nonEmpty': return limit === false ? null : '';
    case 'email': return 'not-an-address';
    case 'url': return 'not-an-address';
    case 'min': case 'minLength': return typeof limit !== 'number' ? null : limit <= 1 ? '' : rule === 'min' && limit > 12 ? null : 'a'.repeat(limit - 1);
    case 'maxLength': return typeof limit === 'number' && limit < 200 ? 'a'.repeat(limit + 1) : null;
    case 'pattern': case 'regex': case 'matches': return limit instanceof RegExp && limit.source.length < 200 && !/[+*}]\)[+*{]/.test(limit.source) && !limit.test('?') ? '?' : null;
  }
  return null;
}

/** Tried when a rule turns down the first thing that came to mind. */
const GOOD = ['Test value', '12 Main Street', 'Pizza-1234', '10', '100', '12345678', '+15550100', 'ann@example.com', 'https://example.com'];

/** Something a field takes. */
export function goodFor(f: Pick<CodeField, 'name' | 'type' | 'options'>): string | boolean {
  switch (f.type) {
    case 'checkbox': return true;
    case 'select': return f.options?.[1] ?? f.options?.[0] ?? 'x';
    case 'email': return 'ann@example.com';
    case 'number': case 'range': return '2';
    case 'password': return 'Pizza-1234';
    case 'date': return '2030-01-15';
    case 'time': return '10:00';
    case 'url': return 'https://example.com';
  }
  return /e-?mail/i.test(f.name) ? 'ann@example.com' : /phone|mobile/i.test(f.name) || f.type === 'tel' ? '+15550100' : /street|address/i.test(f.name) ? '12 Main Street' : /zip|post ?code/i.test(f.name) ? '10001' : /password/i.test(f.name) ? 'Pizza-1234' : /quantity|amount|guests|how many/i.test(f.name) ? '2' : 'Test';
}

/** Whether an address is one of a route: `/pizza/7` of `/pizza/:id`. */
export function fits(route: string, path: string): boolean {
  const [a, b] = [route, path].map((s) => s.replace(/\/$/, '').split('/'));
  return a.length === b.length && a.every((s, i) => s.startsWith(':') || s === b[i]);
}

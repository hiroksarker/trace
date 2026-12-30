import { type Dirent, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, relative, sep } from 'node:path';
import { parse, parseExpression } from '@babel/parser';
import { fromHtml } from './template.js';

/**
 * Reads the code of a web app without running any of it: files are only parsed, and simple values worked out
 * (a name, a list that is written down, a rule such as `!email.trim()`). Whatever can't be known stays unknown.
 */

// Babel's tree. Its types would say little here, as each step looks at `type` first.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Node = any;

/** What can't be known from the code alone. */
export const UNKNOWN = Symbol('unknown');

export interface State {
  name: string;
  init: unknown;
}

export type Bound = { value: unknown } | { node: Node; scope: Scope } | { state: State } | { setter: State } | { props: Map<string, Bound> };

export class Scope {
  readonly vars = new Map<string, Bound>();
  constructor(readonly mod: Module, readonly up?: Scope) {}
  find(name: string): Bound | undefined {
    return this.vars.get(name) ?? this.up?.find(name);
  }
}

export interface Module {
  file: string;
  body: Node[];
  /** Names from other files. */
  imports: Map<string, { from: string; name: string }>;
  exports: Map<string, Node>;
  /** `export { a } from './b'` and `export * from './c'`. */
  passes: { name: string; as: string; from: string }[];
  scope: Scope;
  /** What a Vue, Svelte or HTML file shows. */
  template?: Node;
}

const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'coverage', 'venv', '__pycache__', 'storybook-static', '__mocks__', '__snapshots__']);
export const TEST_FILE = /(?:\.(?:test|spec|cy|e2e|stories|story)\.[cm]?[jt]sx?$)|(?:^|\/)(?:__tests__|e2e|tests?|cypress|playwright)\//;
const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|html)$/;
const MOST_FILES = 6000;
const LARGEST = 400_000;

export class Source {
  readonly files: string[] = [];
  /** Tests the code already has. */
  readonly testFiles: string[] = [];
  private readonly mods = new Map<string, Module | null>();
  private readonly known: Set<string>;
  private readonly aliases: [string, string][] = [];
  private words: Map<string, string> | null = null;
  /** What the changing parts of the address are on the page that is looked at, such as `{ id: '1' }`. */
  params: Record<string, string> = {};
  private readonly wordFiles: string[] = [];

  /** `root` is the git project, `app` the folder of the web app in it. */
  constructor(readonly root: string, readonly app: string) {
    const look = (dir: string, depth: number) => {
      let entries: Dirent[] = [];
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        // A folder nobody may read.
      }
      for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (this.files.length >= MOST_FILES) return;
        const path = join(dir, e.name);
        // A link can lead out of the project.
        if (e.isDirectory()) {
          if (depth < 12 && !e.name.startsWith('.') && !SKIP.has(e.name)) look(path, depth + 1);
        } else if (e.isFile()) {
          const at = relative(app, path).split(sep).join('/');
          if (CODE.test(e.name) && !e.name.endsWith('.d.ts')) (TEST_FILE.test(at) ? this.testFiles : this.files).push(path);
          else if (/(?:^|\/)en(?:[-_](?:US|GB))?(?:\/[\w-]+)?\.json$/i.test(at)) this.wordFiles.push(path);
        }
      }
    };
    look(app, 0);
    this.known = new Set(this.files);
    for (const name of ['tsconfig.json', 'tsconfig.app.json', 'jsconfig.json']) this.readAliases(join(app, name));
    if (!this.aliases.length) for (const base of ['src', '.']) this.aliases.push(['@/', join(app, base) + sep], ['~/', join(app, base) + sep]);
  }

  /** Its path in the project, as people write it. */
  name(file: string): string {
    return relative(this.root, file).split(sep).join('/');
  }

  text(file: string): string {
    try {
      return statSync(file).size > LARGEST ? '' : readFileSync(file, 'utf8');
    } catch {
      return '';
    }
  }

  private readAliases(file: string) {
    const text = this.text(file);
    if (!text) return;
    try {
      const c = valueOf(parseExpression(`(${text})`)) as { compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } };
      const base = join(dirname(file), c.compilerOptions?.baseUrl ?? '.');
      for (const [from, to] of Object.entries(c.compilerOptions?.paths ?? {})) if (to?.[0]) this.aliases.push([from.replace(/\*$/, ''), join(base, to[0].replace(/\*$/, '')) + (to[0].endsWith('/*') ? sep : '')]);
      if (c.compilerOptions?.baseUrl) this.aliases.push(['', base + sep]);
    } catch {
      // Without its short names, only full ones are followed.
    }
  }

  /** The file an import means; null for a package. */
  resolve(from: string, what: string): string | null {
    const tries = what.startsWith('.') ? [join(dirname(from), what)] : this.aliases.filter(([a]) => what.startsWith(a)).map(([a, to]) => normalize(to + what.slice(a.length)));
    for (const t of tries) {
      const bare = t.replace(/\.[cm]?jsx?$/, '');
      for (const base of [t, bare]) for (const end of ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.vue', '.svelte', '/index.tsx', '/index.ts', '/index.jsx', '/index.js']) {
        if (this.known.has(base + end)) return base + end;
      }
    }
    return null;
  }

  module(file: string): Module | null {
    const had = this.mods.get(file);
    if (had !== undefined) return had;
    // A file that leads back to itself finds nothing the second time.
    this.mods.set(file, null);
    const m = this.read(file);
    this.mods.set(file, m);
    return m;
  }

  private read(file: string): Module | null {
    const text = this.text(file);
    if (!text) return null;
    const kind = extname(file);
    let script = text;
    let template: Node | undefined;
    if (kind === '.vue' || kind === '.svelte' || kind === '.html') {
      const parts = fromHtml(text, kind.slice(1) as 'vue' | 'svelte' | 'html');
      script = parts.script;
      template = parts.root;
    }
    let body: Node[];
    try {
      const jsx = !/\.[cm]?ts$/.test(file);
      body = parse(script, { sourceType: 'unambiguous', errorRecovery: true, allowReturnOutsideFunction: true, plugins: [...(jsx ? ['jsx' as const] : []), ...(/\.[cm]?jsx?$/.test(file) ? ['flow' as const] : ['typescript' as const]), 'decorators-legacy'] }).program.body;
    } catch {
      if (!template) return null;
      body = [];
    }
    const mod = { file, body, imports: new Map(), exports: new Map(), passes: [], template } as unknown as Module;
    mod.scope = new Scope(mod);
    for (const n of body) this.declare(mod, n);
    return mod;
  }

  private declare(mod: Module, n: Node) {
    if (n.type === 'ImportDeclaration') {
      for (const s of n.specifiers) mod.imports.set(s.local.name, { from: n.source.value, name: s.type === 'ImportDefaultSpecifier' ? 'default' : s.type === 'ImportNamespaceSpecifier' ? '*' : s.imported.name ?? s.imported.value });
    } else if (n.type === 'ExportNamedDeclaration') {
      if (n.declaration) {
        this.declare(mod, n.declaration);
        for (const name of namesIn(n.declaration)) mod.exports.set(name, { type: 'Identifier', name });
      }
      for (const s of n.specifiers ?? []) {
        const [name, as] = [s.local?.name ?? s.local?.value, s.exported.name ?? s.exported.value];
        if (n.source) mod.passes.push({ name, as, from: n.source.value });
        else mod.exports.set(as, { type: 'Identifier', name });
      }
    } else if (n.type === 'ExportAllDeclaration') mod.passes.push({ name: '*', as: '*', from: n.source.value });
    else if (n.type === 'ExportDefaultDeclaration') {
      if (n.declaration.id) this.declare(mod, n.declaration);
      mod.exports.set('default', n.declaration.id ? { type: 'Identifier', name: n.declaration.id.name } : n.declaration);
    } else bindStatement(n, mod.scope);
  }

  /** What a name in a file stands for, also when it comes from another file. */
  bound(name: string, scope: Scope, deep = 0): Bound | undefined {
    const near = scope.find(name);
    if (deep > 8) return near;
    if (near) return ('node' in near && near.node.type === 'MemberExpression' && this.member(near.node, near.scope, deep + 1)) || near;
    const from = scope.mod.imports.get(name);
    return from && this.exported(scope.mod.file, from.from, from.name, deep + 1);
  }

  /** What `useShop().cart` or `props.cart` stands for, when that is a state, a function or something written down. */
  member(n: Node, scope: Scope, deep = 0): Bound | undefined {
    if (deep > 8 || n.computed) return undefined;
    const from = unwrap(n.object);
    if (from.type === 'Identifier') {
      const b = scope.find(from.name);
      if (b && 'props' in b) return b.props.get(n.property.name);
      if (!b || !('node' in b) || unwrap(b.node).type !== 'CallExpression') return undefined;
      return this.member({ ...n, object: unwrap(b.node) }, b.scope, deep + 1);
    }
    const all = from.type === 'CallExpression' ? this.context(from, scope) : null;
    const prop = all?.node.properties.find((p: Node) => p.key?.name === n.property.name);
    if (!all || !prop) return undefined;
    const value = prop.type === 'ObjectMethod' ? { ...prop, type: 'FunctionExpression' } : prop.value;
    return value.type === 'Identifier' ? this.bound(value.name, all.scope, deep + 1) : { node: value, scope: all.scope };
  }

  private readonly shared = new Map<Node, { node: Node; scope: Scope } | null>();

  /** What `useContext(Shop)`, or a hook around it, gives: the object its provider was given. */
  private context(call: Node, scope: Scope, deep = 0): { node: Node; scope: Scope } | null {
    if (deep > 4 || call.callee.type !== 'Identifier') return null;
    if (/^use(?:Context)?$/.test(call.callee.name) && call.arguments[0]?.type === 'Identifier') {
      const b = this.bound(call.arguments[0].name, scope);
      if (!b || !('node' in b)) return null;
      const had = this.shared.get(b.node);
      if (had !== undefined) return had;
      this.shared.set(b.node, null);
      const found = this.provided(b.node);
      this.shared.set(b.node, found);
      return found;
    }
    const b = this.bound(call.callee.name, scope);
    const fn = b && 'node' in b ? unwrap(b.node) : null;
    if (!fn || !b || !('scope' in b) || !/Function/.test(fn.type)) return null;
    if (fn.body.type !== 'BlockStatement') return fn.body.type === 'CallExpression' ? this.context(fn.body, b.scope, deep + 1) : null;
    for (const s of fn.body.body) for (const d of [s.argument, ...(s.declarations ?? []).map((x: Node) => x.init)]) {
      const found = d?.type === 'CallExpression' ? this.context(d, b.scope, deep + 1) : null;
      if (found) return found;
    }
    return null;
  }

  private provided(context: Node): { node: Node; scope: Scope } | null {
    for (const f of this.files) {
      const text = this.text(f);
      const names = new Set([...text.matchAll(/<(\w+)(?:\.Provider)?\s+value=/g)].map((m) => m[1]));
      const mod = names.size ? this.module(f) : null;
      if (!mod) continue;
      for (const name of names) {
        const b = this.bound(name, mod.scope);
        if (!b || !('node' in b) || b.node !== context) continue;
        const holds = (n: Node): Node => {
          if (!n || typeof n !== 'object') return null;
          if (n.type === 'JSXElement' && (n.openingElement.name.object?.name ?? n.openingElement.name.name) === name) return n.openingElement.attributes.find((a: Node) => a.name?.name === 'value')?.value?.expression ?? null;
          for (const k of Object.keys(n)) if (k !== 'loc') {
            const found = holds(n[k]);
            if (found) return found;
          }
          return null;
        };
        for (const c of [...mod.scope.vars.values(), ...[...mod.exports.values()].map((node) => ({ node, scope: mod.scope }))]) {
          const fn = 'node' in c ? unwrap(c.node) : null;
          if (!fn || !/Function/.test(fn.type)) continue;
          let value = holds(fn.body);
          if (!value) continue;
          const scope = new Scope(mod, mod.scope);
          for (const st of fn.body.body ?? []) bindStatement(st, scope, (n) => this.value(n, scope));
          for (let i = 0; i < 4 && value && value.type !== 'ObjectExpression'; i++) {
            const v = value.type === 'Identifier' ? scope.find(value.name) : undefined;
            value = value.type === 'CallExpression' ? unwrap(value.arguments[0]?.body?.type === 'BlockStatement' ? value.arguments[0].body.body.at(-1)?.argument : value.arguments[0]?.body) : v && 'node' in v ? unwrap(v.node) : null;
          }
          if (value) return { node: value, scope };
        }
      }
    }
    return null;
  }

  exported(from: string, what: string, name: string, deep = 0): Bound | undefined {
    const file = this.resolve(from, what);
    const mod = file && this.module(file);
    if (!mod || deep > 8) return undefined;
    // The component a Vue or Svelte file is.
    if (mod.template && name === 'default') return { node: { type: 'Template', mod }, scope: mod.scope };
    const node = mod.exports.get(name);
    if (node) return node.type === 'Identifier' ? this.bound(node.name, mod.scope, deep + 1) : { node, scope: mod.scope };
    for (const p of mod.passes) {
      if (p.as !== name && p.as !== '*') continue;
      const found = this.exported(mod.file, p.from, p.as === '*' ? name : p.name, deep + 1);
      if (found) return found;
    }
    return undefined;
  }

  /** The English words behind a key such as `cart.empty`, for apps that are translated. */
  translated(key: string): string | null {
    if (!this.words) {
      this.words = new Map();
      const put = (o: unknown, at: string) => {
        if (typeof o === 'string') this.words!.set(at, o);
        else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) put(v, at ? `${at}.${k}` : k);
      };
      for (const f of this.wordFiles) {
        try {
          put(JSON.parse(this.text(f)), '');
        } catch {
          // Not a list of words.
        }
      }
    }
    return this.words.get(key.replace(/^[\w-]+:/, '')) ?? (/\s/.test(key) ? key : null);
  }

  /** `useParams().id`, `params.id` and `route.params.id`. */
  private param(n: Node, scope: Scope): string | undefined {
    if (n.computed || !Object.hasOwn(this.params, n.property.name)) return undefined;
    let from = unwrap(n.object);
    if (from.type === 'Identifier') {
      const b = scope.find(from.name);
      if (from.name === 'params' && (!b || ('value' in b && b.value === UNKNOWN))) return this.params[n.property.name];
      from = b && 'node' in b ? unwrap(b.node) : from;
    }
    return (from.type === 'CallExpression' && from.callee.name === 'useParams') || (/MemberExpression/.test(from.type) && from.property.name === 'params') ? this.params[n.property.name] : undefined;
  }

  // ---- values ----

  /** Works out a value; `UNKNOWN` when the code alone doesn't say. `now` has what states are at that moment. */
  value(n: Node, scope: Scope, now?: Map<State, unknown>, deep = 0): unknown {
    if (!n || deep > 40) return UNKNOWN;
    const v = (m: Node, s = scope) => this.value(m, s, now, deep + 1);
    switch (n.type) {
      case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral': return n.value;
      case 'NullLiteral': return null;
      case 'RegExpLiteral':
        try {
          return new RegExp(n.pattern, n.flags);
        } catch {
          return UNKNOWN;
        }
      case 'TemplateLiteral': {
        const parts = n.expressions.map((e: Node) => v(e));
        return parts.includes(UNKNOWN) || parts.some((p: unknown) => typeof p === 'object') ? UNKNOWN : n.quasis.map((q: Node, i: number) => q.value.cooked + (i < parts.length ? String(parts[i]) : '')).join('');
      }
      case 'TSAsExpression': case 'TSNonNullExpression': case 'TSSatisfiesExpression': case 'ParenthesizedExpression': case 'TypeCastExpression': case 'ChainExpression': return v(n.expression);
      case 'Identifier': {
        if (n.name === 'undefined') return undefined;
        const b = this.bound(n.name, scope);
        return b ? this.of(b, now, deep) : UNKNOWN;
      }
      case 'ArrayExpression': return n.elements.flatMap((e: Node) => {
        if (e?.type !== 'SpreadElement') return [e ? v(e) : undefined];
        const more = v(e.argument);
        return Array.isArray(more) ? more : [UNKNOWN];
      });
      case 'ObjectExpression': {
        const o: Record<string, unknown> = {};
        for (const p of n.properties) {
          if (p.type === 'SpreadElement') {
            const more = v(p.argument);
            if (more && typeof more === 'object') Object.assign(o, more);
          } else if (!p.computed) o[p.key.name ?? p.key.value] = p.type === 'ObjectMethod' ? UNKNOWN : v(p.value);
        }
        return o;
      }
      case 'MemberExpression': case 'OptionalMemberExpression': {
        // Vue keeps the value of a state in `.value`.
        if (n.object.type === 'Identifier' && !n.computed && n.property.name === 'value') {
          const b = this.bound(n.object.name, scope);
          if (b && 'state' in b) return this.of(b, now, deep);
        }
        const param = this.param(n, scope);
        if (param !== undefined) return param;
        const known = this.member(n, scope, 1);
        if (known) return this.of(known, now, deep);
        const o = v(n.object);
        if (o === UNKNOWN) return UNKNOWN;
        const key = n.computed ? v(n.property) : n.property.name;
        if (o === null || o === undefined) return n.type === 'OptionalMemberExpression' ? undefined : UNKNOWN;
        if (typeof o === 'string' || Array.isArray(o)) return key === 'length' || typeof key === 'number' ? (o as string)[key as number] : UNKNOWN;
        return typeof o === 'object' && typeof key === 'string' && Object.hasOwn(o, key) ? (o as Record<string, unknown>)[key] : UNKNOWN;
      }
      case 'UnaryExpression': {
        const x = v(n.argument);
        if (n.operator === 'typeof' || x === UNKNOWN) return UNKNOWN;
        return n.operator === '!' ? !x : n.operator === '-' ? -(x as number) : n.operator === '+' ? Number(x) : UNKNOWN;
      }
      case 'LogicalExpression': {
        const a = v(n.left);
        const b = () => v(n.right);
        if (a !== UNKNOWN) return n.operator === '&&' ? (a ? b() : a) : n.operator === '||' ? (a ? a : b()) : a ?? b();
        const other = b();
        // One side can settle it.
        if (n.operator === '&&' && other !== UNKNOWN && !other) return other;
        if (n.operator === '||' && other !== UNKNOWN && other && typeof other === 'boolean') return other;
        return UNKNOWN;
      }
      case 'ConditionalExpression': {
        const t = v(n.test);
        return t === UNKNOWN ? UNKNOWN : v(t ? n.consequent : n.alternate);
      }
      case 'BinaryExpression': {
        const [a, b] = [v(n.left), v(n.right)] as [number, number];
        if ((a as unknown) === UNKNOWN || (b as unknown) === UNKNOWN) return UNKNOWN;
        switch (n.operator) {
          case '===': return a === b;
          case '!==': return a !== b;
          // eslint-disable-next-line eqeqeq
          case '==': return a == b;
          // eslint-disable-next-line eqeqeq
          case '!=': return a != b;
          case '<': return a < b;
          case '>': return a > b;
          case '<=': return a <= b;
          case '>=': return a >= b;
          case '+': return a + b;
          case '-': return a - b;
          case '*': return a * b;
          case '/': return a / b;
          case '%': return a % b;
        }
        return UNKNOWN;
      }
      case 'CallExpression': case 'OptionalCallExpression': return this.call(n, v, scope, now, deep);
    }
    return UNKNOWN;
  }

  /** What stands at `paths.auth.login` in an object that is written down. */
  written(n: Node, scope: Scope, deep = 0): { node: Node; scope: Scope } | null {
    n = unwrap(n);
    if (deep > 8 || !n) return null;
    if (n.type === 'Identifier') {
      const b = this.bound(n.name, scope);
      return b && 'node' in b ? (unwrap(b.node).type === 'Identifier' ? this.written(b.node, b.scope, deep + 1) : { node: unwrap(b.node), scope: b.scope }) : null;
    }
    if (!/MemberExpression/.test(n.type) || n.computed) return null;
    const on = this.written(n.object, scope, deep + 1);
    const p = on?.node.type === 'ObjectExpression' ? on.node.properties.find((q: Node) => (q.key?.name ?? q.key?.value) === n.property.name) : null;
    return p ? { node: p.type === 'ObjectMethod' ? { ...p, type: 'FunctionExpression' } : unwrap(p.value), scope: on!.scope } : null;
  }

  /** What a parameter gets: its default when it was left out. */
  given(p: Node, value: unknown, up: Scope): unknown {
    return value === undefined && p.type === 'AssignmentPattern' ? this.value(p.right, up) : value;
  }

  /** The value of a function that only works something out. */
  apply(fn: Node, up: Scope, args: unknown[], now: Map<State, unknown> | undefined, deep: number): unknown {
    if (!/Function/.test(fn?.type ?? '') || fn.async || deep > 30) return UNKNOWN;
    const scope = new Scope(up.mod, up);
    fn.params.forEach((p: Node, i: number) => bindValue(p, this.given(p, args[i], up), scope));
    if (fn.body.type !== 'BlockStatement') return this.value(fn.body, scope, now, deep + 1);
    for (const s of fn.body.body) {
      if (s.type === 'ReturnStatement') return s.argument ? this.value(s.argument, scope, now, deep + 1) : undefined;
      if (s.type !== 'VariableDeclaration') return UNKNOWN;
      bindStatement(s, scope, (n) => this.value(n, scope, now));
    }
    return undefined;
  }

  private each(name: string, on: unknown[], fn: Node, start: unknown, scope: Scope, now: Map<State, unknown> | undefined, deep: number): unknown {
    const one = (x: unknown, i: number) => (x === UNKNOWN ? UNKNOWN : this.apply(fn, scope, [x, i], now, deep + 1));
    const list = on.slice(0, 200);
    switch (name) {
      case 'map': return list.map(one);
      case 'filter': return list.filter((x, i) => {
        const keep = one(x, i);
        return keep === UNKNOWN || keep;
      });
      case 'find': {
        for (const [i, x] of list.entries()) {
          const hit = one(x, i);
          if (hit) return hit === UNKNOWN ? UNKNOWN : x;
        }
        return undefined;
      }
      case 'some': case 'every': {
        const all = list.map(one);
        const settles = name === 'some';
        return all.some((x) => x !== UNKNOWN && !!x === settles) ? settles : all.includes(UNKNOWN) ? UNKNOWN : !settles;
      }
      case 'reduce': {
        let sum = start;
        for (const x of list) sum = sum === UNKNOWN || x === UNKNOWN ? UNKNOWN : this.apply(fn, scope, [sum, x], now, deep + 1);
        return sum;
      }
      case 'sort': case 'toSorted': return on;
    }
    return UNKNOWN;
  }

  of(b: Bound, now?: Map<State, unknown>, deep = 0): unknown {
    if ('value' in b) return b.value;
    if ('state' in b) return now?.has(b.state) ? now.get(b.state) : b.state.init;
    if ('node' in b) return /Function|^Class|^Template$/.test(b.node.type) ? UNKNOWN : this.value(b.node, b.scope, now, deep + 1);
    return UNKNOWN;
  }

  /** The calls rules are made of. */
  private call(n: Node, v: (m: Node) => unknown, scope: Scope, now: Map<State, unknown> | undefined, deep: number): unknown {
    const c = n.callee;
    const args = () => n.arguments.map((a: Node) => v(a));
    if (c.type === 'Identifier') {
      const [a] = args();
      if (['t', 'tr', '$t', '__', 'gettext', 'translate'].includes(c.name)) return typeof a === 'string' ? this.translated(a) ?? UNKNOWN : UNKNOWN;
      if (/^(?:Number|parseFloat|parseInt|String|Boolean|isNaN)$/.test(c.name) && a === UNKNOWN) return UNKNOWN;
      if (c.name === 'Number' || c.name === 'parseFloat' || c.name === 'parseInt') return c.name === 'Number' ? Number(a) : parseFloat(String(a));
      if (c.name === 'String') return String(a);
      if (c.name === 'Boolean') return !!a;
      if (c.name === 'isNaN') return Number.isNaN(Number(a));
      if (c.name === 'useMemo' && n.arguments[0]?.type === 'ArrowFunctionExpression' && n.arguments[0].body.type !== 'BlockStatement') return v(n.arguments[0].body);
      // A small function of the app itself, such as `money(12.5)`.
      const b = this.bound(c.name, scope);
      return b && 'node' in b ? this.apply(unwrap(b.node), b.scope, args(), now, deep) : UNKNOWN;
    }
    if (c.type !== 'MemberExpression' && c.type !== 'OptionalMemberExpression') return UNKNOWN;
    const name = c.property.name as string;
    if (name === 't' || name === '$t') {
      const [a] = args();
      return typeof a === 'string' ? this.translated(a) ?? UNKNOWN : UNKNOWN;
    }
    if (c.object.name === 'Number' && /^is(?:NaN|Integer|Finite)$/.test(name)) {
      const [a] = args();
      return a === UNKNOWN ? UNKNOWN : (Number as unknown as Record<string, (x: unknown) => boolean>)[name](a);
    }
    if (c.object.name === 'Object' && name === 'keys') {
      const [a] = args();
      return a && typeof a === 'object' ? Object.keys(a) : UNKNOWN;
    }
    const on = v(c.object);
    if (on === UNKNOWN || (on && typeof on === 'object' && !Array.isArray(on) && !(on instanceof RegExp))) {
      const f = this.written(c, scope);
      return f && /Function/.test(f.node.type) ? this.apply(f.node, f.scope, args(), now, deep) : UNKNOWN;
    }
    if (Array.isArray(on) && name === 'filter' && n.arguments[0]?.name === 'Boolean') return on.filter(Boolean);
    if (Array.isArray(on) && n.arguments[0] && /Function/.test(n.arguments[0].type)) return this.each(name, on, n.arguments[0], n.arguments[1] ? v(n.arguments[1]) : undefined, scope, now, deep);
    const given = args();
    if (given.includes(UNKNOWN)) return UNKNOWN;
    if (Array.isArray(on) && name === 'slice') return on.slice(given[0] as number, given[1] as number);
    if (Array.isArray(on) && name === 'join' && !on.includes(UNKNOWN)) return on.join(given[0] === undefined ? ',' : String(given[0]));
    if (on instanceof RegExp && name === 'test') return safeTest(on, String(given[0]));
    if (typeof on === 'string') {
      if (name === 'match') return given[0] instanceof RegExp ? (safeTest(given[0], on) ? [on] : null) : UNKNOWN;
      if (['trim', 'toLowerCase', 'toUpperCase', 'includes', 'startsWith', 'endsWith', 'slice', 'indexOf'].includes(name)) return (on as unknown as Record<string, (...a: unknown[]) => unknown>)[name](...given);
      if (name === 'replace' && given[0] instanceof RegExp && given[1] === '') return on.length < 200 && !slow(given[0]) ? on.replace(given[0], '') : UNKNOWN;
    }
    if (typeof on === 'number' && name === 'toFixed') return on.toFixed(Math.min(20, Math.max(0, Number(given[0] ?? 0) || 0)));
    if (Array.isArray(on) && name === 'includes' && !on.includes(UNKNOWN)) return on.includes(given[0]);
    return UNKNOWN;
  }
}

/** A pattern from someone's code that could take for ever, such as `(a+)+`, is not tried. */
const slow = (re: RegExp) => /[+*}]\)?[+*{]|\([^)]*[+*][^)]*\)[+*{]/.test(re.source);
const safeTest = (re: RegExp, on: string) => (on.length > 200 || slow(re) ? UNKNOWN : new RegExp(re.source, re.flags.replace(/[gy]/g, '')).test(on));

/** A value that needs nothing from around it, as in JSON. */
function valueOf(n: Node): unknown {
  if (n.type === 'ObjectExpression') return Object.fromEntries(n.properties.map((p: Node) => [p.key.name ?? p.key.value, valueOf(p.value)]));
  if (n.type === 'ArrayExpression') return n.elements.map(valueOf);
  return n.value;
}

const namesIn = (d: Node): string[] => (d.id ? [d.id.name] : (d.declarations ?? []).flatMap((x: Node) => (x.id.type === 'Identifier' ? [x.id.name] : [])));

/** Gives the names in a parameter their part of a value. */
export function bindValue(to: Node, value: unknown, scope: Scope) {
  if (to?.type === 'AssignmentPattern') to = to.left;
  if (to?.type === 'Identifier') scope.vars.set(to.name, { value });
  else if (to?.type === 'ObjectPattern') {
    for (const q of to.properties) {
      const name = q.value?.name ?? q.value?.left?.name ?? q.argument?.name;
      const v = q.key && value && typeof value === 'object' ? (value as Record<string, unknown>)[q.key.name] : UNKNOWN;
      if (name) scope.vars.set(name, { value: v === undefined ? UNKNOWN : v });
    }
  } else if (to?.type === 'ArrayPattern') to.elements.forEach((e: Node, i: number) => bindValue(e, Array.isArray(value) ? value[i] ?? UNKNOWN : UNKNOWN, scope));
}

/** States that only say the app is still loading are over by the time a person looks. */
const BUSY = /load|pending|fetching|busy|submitting|saving|sending/i;

/** Notes what a statement gives a name to. */
export function bindStatement(n: Node, scope: Scope, value?: (n: Node) => unknown) {
  if (/^(?:Function|Class)Declaration$/.test(n.type) && n.id) return void scope.vars.set(n.id.name, { node: n, scope });
  if (n.type !== 'VariableDeclaration') return;
  for (const d of n.declarations) {
    const init = unwrap(d.init);
    if (!init) continue;
    const called = init.type === 'CallExpression' ? init.callee.name ?? init.callee.property?.name : '';
    const start = (first: Node) => (first ? value?.(first.type === 'ArrowFunctionExpression' ? first.body : first) ?? (first.type === 'NullLiteral' ? null : UNKNOWN) : undefined);
    if (d.id.type === 'ArrayPattern' && /^use\w*State$|^createSignal$/.test(called)) {
      const [a, set] = d.id.elements;
      const state: State = { name: a?.name ?? '', init: BUSY.test(a?.name ?? '') ? false : start(init.arguments[0]) };
      if (a?.name) scope.vars.set(a.name, { state });
      if (set?.name) scope.vars.set(set.name, { setter: state });
    } else if (d.id.type === 'Identifier' && ['ref', 'shallowRef', 'reactive', '$state'].includes(called)) {
      const state: State = { name: d.id.name, init: BUSY.test(d.id.name) ? false : start(init.arguments[0]) };
      scope.vars.set(d.id.name, { state });
    } else if (d.id.type === 'Identifier') scope.vars.set(d.id.name, { node: init, scope });
    else if (d.id.type === 'ObjectPattern') {
      for (const p of d.id.properties) {
        const [key, to] = [p.key?.name, p.value?.type === 'AssignmentPattern' ? p.value.left : p.value];
        if (key && to?.type === 'Identifier') scope.vars.set(to.name, { node: { type: 'MemberExpression', object: init, property: { type: 'Identifier', name: key }, computed: false, loc: d.loc }, scope });
      }
    }
  }
}

export function unwrap(n: Node): Node {
  while (n && ['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'ParenthesizedExpression', 'AwaitExpression', 'ChainExpression'].includes(n.type)) n = n.expression ?? n.argument;
  return n;
}

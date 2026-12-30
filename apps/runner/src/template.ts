import { parseExpression } from '@babel/parser';
import type { Node } from './source.js';

/**
 * Turns the markup of a Vue, Svelte or HTML file into the same tree JSX has, so one reader does for all of them:
 * `v-if` becomes `test && …`, `v-for` a `.map`, `{{ x }}` an expression, `@click` an `onClick`.
 */

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', rsquo: '’', mdash: '—', copy: '©' };
const plain = (s: string) => s.replace(/&(?:#(\d+)|(\w+));/g, (all, n, w) => (n ? String.fromCodePoint(Math.min(Number(n), 0x10ffff)) : ENTITY[w] ?? all));

export function fromHtml(text: string, kind: 'vue' | 'svelte' | 'html'): { script: string; root: Node } {
  const line = (at: number) => ({ start: { line: text.slice(0, at).split('\n').length } });
  const expr = (code: string, at: number): Node | null => {
    try {
      const n = parseExpression(code.trim(), { plugins: ['typescript', 'jsx'], errorRecovery: true });
      n.loc = line(at) as never;
      return n;
    } catch {
      return null;
    }
  };
  // Blank, so what comes after keeps its line.
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  let script = '';
  let rest = text.replace(/<!--[\s\S]*?-->/g, blank).replace(/<style\b[\s\S]*?<\/style>/gi, blank).replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (all, about: string, code: string, at: number) => {
    if (kind !== 'html' && !/type="(?:application|text\/x)/.test(about)) {
      const from = at + all.indexOf(code);
      const lines = text.slice(0, from).split('\n').length - 1;
      script += '\n'.repeat(Math.max(0, lines - (script.split('\n').length - 1))) + code;
    }
    return blank(all);
  });
  if (kind === 'vue') {
    const from = rest.search(/<template\b/);
    const to = rest.lastIndexOf('</template>');
    if (from >= 0 && to > from) {
      const open = rest.indexOf('>', from) + 1;
      rest = blank(rest.slice(0, open)) + rest.slice(open, to);
    }
  }
  if (kind === 'svelte') rest = rest.replace(/\{[#/:@][^}]*\}/g, blank);

  const make = (name: string, at: number): Node => ({ type: 'JSXElement', openingElement: { name: { type: 'JSXIdentifier', name }, attributes: [] }, children: [], loc: line(at) });
  const root = make('main', 0);
  const stack: Node[] = [root];
  const hold = (n: Node, at: number) => ({ type: 'JSXExpressionContainer', expression: n, loc: line(at) });
  const say = (from: number, to: number) => {
    const words = rest.slice(from, to);
    if (!words.trim()) return;
    const parts = kind === 'html' ? [words] : words.split(kind === 'vue' ? /(\{\{[\s\S]*?\}\})/ : /(\{[^{}]*\})/);
    for (const p of parts) {
      const n = kind !== 'html' && p.startsWith('{') ? expr(p.replace(/^\{+|\}+$/g, ''), from) : null;
      if (n) stack.at(-1).children.push(hold(n, from));
      else if (p.trim()) stack.at(-1).children.push({ type: 'JSXText', value: plain(p), loc: line(from) });
    }
  };
  const tag = /<(\/?)([a-zA-Z][\w.:-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\}|[^\s>"'{]+))?|\s+\{[^}]*\})*)\s*(\/?)>/g;
  let last = 0;
  for (let m = tag.exec(rest); m; m = tag.exec(rest)) {
    say(last, m.index);
    last = tag.lastIndex;
    const [, shut, raw, attrs, self] = m;
    const name = raw.includes('-') && kind === 'vue' ? raw.replace(/(?:^|-)(\w)/g, (_, c: string) => c.toUpperCase()) : raw;
    if (shut) {
      const i = stack.map((e) => e.openingElement.name.name as string).lastIndexOf(name);
      if (i > 0) stack.length = i;
      continue;
    }
    const el = make(name, m.index);
    let outer: Node = el;
    let test: Node | null = null;
    let each = '';
    for (const a of attrs.matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|\{((?:[^{}]|\{[^{}]*\})*)\}|([^\s>"'{]+)))?/g)) {
      const key = a[1];
      const val = a[2] ?? a[3] ?? a[5];
      const put = (k: string, value: Node | null) => el.openingElement.attributes.push({ type: 'JSXAttribute', name: { type: 'JSXIdentifier', name: k }, value, loc: line(m.index) });
      const code = a[4] ?? val ?? '';
      const press = /^(?:@|v-on:|on:)([\w-]+)/.exec(key)?.[1];
      if (kind === 'vue' && key === 'v-if') test = expr(code, m.index);
      else if (kind === 'vue' && key === 'v-show') test ??= expr(code, m.index);
      else if (kind === 'vue' && key === 'v-for') each = code;
      else if (kind === 'vue' && key.startsWith('v-model')) {
        const n = expr(code, m.index);
        if (n) put('value', hold(n, m.index));
      } else if (press) {
        const run = expr(/^[\w.]+$/.test(code.trim()) || /=>|^function/.test(code) ? code : `() => { ${code} }`, m.index);
        if (run) put(`on${press[0].toUpperCase()}${press.slice(1)}`, hold(run, m.index));
      } else if (a[4] !== undefined || (kind === 'vue' && key.startsWith(':'))) {
        const n = expr(code, m.index);
        if (n) put(key.replace(/^:/, ''), hold(n, m.index));
      } else put(key, val === undefined ? null : { type: 'StringLiteral', value: plain(val) });
    }
    if (test) outer = hold({ type: 'LogicalExpression', operator: '&&', left: test, right: outer, loc: line(m.index) }, m.index);
    const of = /^\s*\(?\s*([\w$]+)[^)]*?\)?\s+(?:in|of)\s+([\s\S]+)$/.exec(each);
    const list = of && expr(of[2], m.index);
    if (of && list) {
      outer = hold({
        type: 'CallExpression', callee: { type: 'MemberExpression', object: list, property: { type: 'Identifier', name: 'map' }, computed: false },
        arguments: [{ type: 'ArrowFunctionExpression', params: [{ type: 'Identifier', name: of[1] }], body: outer.type === 'JSXElement' ? outer : outer.expression }], loc: line(m.index),
      }, m.index);
    }
    stack.at(-1).children.push(outer);
    if (!self && !VOID.has(name.toLowerCase())) stack.push(el);
  }
  say(last, rest.length);
  return { script, root };
}

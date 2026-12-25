import ts from 'typescript';
import type { Plugin } from 'vite';

/**
 * Makes the app's text translatable when it is built, so pages are written in plain English. Text between tags and in
 * attributes such as `title` becomes a lookup by itself; text in code is marked with `tr('...')`, which may hold a
 * template or a choice. A sentence stays whole: `<b>{name}</b> has {n} item{n === 1 ? '' : 's'}` becomes two messages,
 * `<0>{0}</0> has {1} item` and `<0>{0}</0> has {1} items`. The translations are in `src/i18n`.
 */

const ATTRIBUTES = new Set(['title', 'placeholder', 'aria-label', 'alt', 'label', 'hint', 'subtitle', 'empty', 'text', 'help', 'note', 'heading', 'description', 'summary', 'confirm', 'action', 'about', 'lead', 'why', 'what', 'unit', 'none', 'aria-description', 'aria-roledescription', 'aria-valuetext', 'data-label', 'data-tip', 'tip', 'saveLabel', 'cancel', 'aria', 'clear']);
const INLINE = new Set(['a', 'b', 'i', 'em', 'strong', 'code', 'kbd', 'span', 'small', 'mark', 'u', 's', 'sup', 'sub', 'time', 'button']);
const WORDS = /\p{L}{2}|\p{L}\b.*\s.*\p{L}/u;
const MAX_VARIANTS = 4;

export interface Message { text: string; /** The count that picks a plural form, where there is one. */ plural: boolean }

type Part =
  | { kind: 'text'; text: string }
  | { kind: 'value'; code: string; /** What it reads as, to tell translators. */ source: string }
  | { kind: 'tag'; code: string; children: Part[] }
  | { kind: 'choice'; test: string; yes: Part[]; no: Part[]; count?: string };

/** Text between tags as React shows it: line breaks and the spaces around them go, other spaces stay. */
function shown(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  return lines
    .map((line, i) => {
      let l = line.replace(/\t/g, ' ');
      if (i > 0) l = l.replace(/^ +/, '');
      if (i < lines.length - 1) l = l.replace(/ +$/, '');
      return l;
    })
    .filter(Boolean)
    .join(' ')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
      if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
      return ({ nbsp: '\u00a0', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", middot: '·', rarr: '→', hellip: '…', ldquo: '“', rdquo: '”', times: '×', mdash: '—', ndash: '–' } as Record<string, string>)[e] ?? all;
    });
}

export function translatable(code: string, file: string): { code: string; messages: Message[] } {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const messages: Message[] = [];
  let used = false;

  const bare = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) ? bare(e.expression) : e);
  const literal = (e: ts.Expression) => (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? e.text : null);
  /** `n` in `n === 1`, `n !== 1` or `n > 1`: the count behind a plural. */
  const countIn = (e: ts.Expression): string | undefined => {
    const b = bare(e);
    if (!ts.isBinaryExpression(b) || b.right.getText() !== '1') return undefined;
    return /^(===|!==|==|!=|>)$/.test(b.operatorToken.getText()) ? gen(b.left) : undefined;
  };

  /** The source of a node with everything inside it made translatable. */
  function gen(node: ts.Node): string {
    // TypeScript starts a text after its spaces, but the space in `<b>{a}</b> {b}` is shown.
    if (ts.isJsxText(node)) return node.getFullText(source);
    const done = replace(node);
    if (done !== null) return done;
    let out = '';
    let at = node.getStart(source);
    node.forEachChild((child) => {
      const start = child.getStart(source);
      if (start < at) return;
      out += code.slice(at, start) + gen(child);
      at = child.end;
    });
    return out + code.slice(at, node.end);
  }

  function replace(node: ts.Node): string | null {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.arguments.length === 1) {
      if (node.expression.text === 'tr') return display(node.arguments[0], true);
      // mark('All') is translated where it is shown, with tr(value).
      const text = node.expression.text === 'mark' ? literal(node.arguments[0]) : null;
      if (text) return messages.push({ text, plural: false }), JSON.stringify(text);
    }
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) return element(node);
    if (ts.isJsxAttribute(node) && node.initializer && ATTRIBUTES.has(node.name.getText(source))) {
      const init = node.initializer;
      if (ts.isStringLiteral(init)) return WORDS.test(init.text) ? `${node.name.getText(source)}={${message([{ kind: 'text', text: shown(init.text) }], false)}}` : null;
      if (ts.isJsxExpression(init) && init.expression) return `${node.name.getText(source)}={${display(init.expression, false)}}`;
    }
    return null;
  }

  /** An expression whose value is shown: the text in it is translated, through choices and templates. */
  function display(node: ts.Expression, marked: boolean): string {
    const e = bare(node);
    const text = literal(e);
    if (text !== null) return WORDS.test(text) ? message([{ kind: 'text', text }], false) : e.getText(source);
    if (ts.isTemplateExpression(e)) {
      const parts = template(e);
      return hasWords(parts) ? message(parts, false) : gen(e);
    }
    if (ts.isConditionalExpression(e)) return `(${gen(e.condition)} ? ${display(e.whenTrue, marked)} : ${display(e.whenFalse, marked)})`;
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) return `(${gen(e.left)} && ${display(e.right, marked)})`;
      if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) return `(${display(e.left, marked)} ${e.operatorToken.getText(source)} ${display(e.right, marked)})`;
      if (op === ts.SyntaxKind.PlusToken && marked) return `(${display(e.left, false)} + ${display(e.right, false)})`;
    }
    const n = counted(e);
    if (n) return message([n], false);
    // tr(value): looked up as it is, for text that comes from a list.
    return marked && !/^(null|undefined|''|"")$/.test(e.getText(source)) ? ((used = true), `__t(${gen(e)})`) : gen(e);
  }

  function template(e: ts.TemplateExpression): Part[] {
    const parts: Part[] = [{ kind: 'text', text: e.head.text }];
    for (const span of e.templateSpans) parts.push(value(span.expression), { kind: 'text', text: span.literal.text });
    return parts;
  }

  const words = (e: ts.Expression): Part[] | null => {
    const b = bare(e);
    const text = literal(b);
    if (text !== null) return text ? [{ kind: 'text', text }] : [];
    if (!ts.isTemplateExpression(b)) return null;
    const parts = template(b);
    return hasWords(parts) ? parts : null;
  };

  /** `plural(n, 'risk')` as a choice between "1 risk" and "{0} risks". */
  const counted = (e: ts.Expression): Part | null => {
    if (!ts.isCallExpression(e) || e.expression.getText(source) !== 'plural') return null;
    const [n, one, many] = e.arguments;
    const word = one && literal(one), words = many ? literal(many) : `${word}s`;
    if (!word || !words) return null;
    const count = gen(n);
    const is = (w: string): Part[] => [{ kind: 'value', code: count, source: n.getText(source) }, { kind: 'text', text: ` ${w}` }];
    return { kind: 'choice', test: `${count} === 1`, yes: is(word), no: is(words), count };
  };

  /** A value inside a sentence. A choice between texts is part of the sentence, not a value. */
  function value(expression: ts.Expression): Part {
    const e = bare(expression);
    if (literal(e) !== null) return { kind: 'text', text: literal(e)! };
    const n = counted(e);
    if (n) return n;
    if (ts.isConditionalExpression(e)) {
      const yes = words(e.whenTrue), no = words(e.whenFalse);
      if (yes && no && (hasWords(yes) || hasWords(no) || countIn(e.condition))) return { kind: 'choice', test: gen(e.condition), yes, no, count: countIn(e.condition) };
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const yes = words(e.right);
      if (yes && hasWords(yes)) return { kind: 'choice', test: gen(e.left), yes, no: [], count: countIn(e.left) };
    }
    return { kind: 'value', code: display(e, false), source: e.getText(source) };
  }

  const hasWords = (parts: Part[]): boolean => parts.some((p) => p.kind === 'text' && WORDS.test(p.text));

  /** Children as parts of a sentence, or null when they hold more than a sentence can. */
  function inline(node: ts.JsxChild): Part | null {
    if (ts.isJsxText(node)) return { kind: 'text', text: shown(node.text) };
    if (ts.isJsxExpression(node)) return node.expression ? value(node.expression) : { kind: 'text', text: '' };
    if (ts.isJsxSelfClosingElement(node)) return { kind: 'value', code: gen(node), source: node.tagName.getText(source) };
    if (!ts.isJsxElement(node)) return null;
    const name = node.openingElement.tagName.getText(source);
    if (!INLINE.has(name) && !/^[A-Z]/.test(name)) return null;
    const children = node.children.map(inline);
    const opening = node.openingElement;
    if (children.some((c) => c === null) || !(children as Part[]).some((c) => (c.kind === 'text' && WORDS.test(c.text)) || c.kind === 'choice' || c.kind === 'value')) return { kind: 'value', code: gen(node), source: name };
    // The element without its children; they are put back in when the sentence is read.
    return { kind: 'tag', code: `${gen(opening)}</${name}>`, children: children as Part[] };
  }

  function element(node: ts.JsxElement | ts.JsxFragment): string {
    const [open, close] = ts.isJsxElement(node) ? [gen(node.openingElement), node.closingElement.getText(source)] : ['<>', '</>'];
    // Text in <code> and <pre> on its own is something to type.
    if (ts.isJsxElement(node) && /^(code|pre|kbd|style)$/.test(node.openingElement.tagName.getText(source))) return `${open}${node.children.map((c) => (ts.isJsxText(c) ? c.text : gen(c))).join('')}${close}`;
    let out = open;
    let run: { node: ts.JsxChild; part: Part }[] = [];
    const flush = () => {
      const isText = (p: Part) => p.kind === 'text' && WORDS.test(p.text);
      const sentence = run.some((r) => isText(r.part) || (r.part.kind === 'choice' && (hasWords(r.part.yes) || hasWords(r.part.no))));
      if (!sentence) {
        out += run.map((r) => (ts.isJsxExpression(r.node) && r.node.expression ? `{${display(r.node.expression, false)}}` : gen(r.node))).join('');
      } else {
        // Icons, fields and buttons at either end aren't part of the sentence.
        const outside = (r: { node: ts.JsxChild; part: Part }) => ((ts.isJsxElement(r.node) && r.node.openingElement.tagName.getText(source) === 'button') || ts.isJsxSelfClosingElement(r.node) || (ts.isJsxElement(r.node) && r.part.kind === 'value') || (r.part.kind === 'text' && !r.part.text.trim()) || (ts.isJsxExpression(r.node) && r.part.kind === 'value' && /<\w/.test(r.part.source)));
        let from = 0, to = run.length;
        while (from < to && outside(run[from])) from++;
        while (to > from && outside(run[to - 1])) to--;
        const plain = (rs: typeof run) => rs.map((r) => (ts.isJsxExpression(r.node) && r.node.expression ? `{${display(r.node.expression, false)}}` : gen(r.node))).join('');
        out += `${plain(run.slice(0, from))}{${message(run.slice(from, to).map((r) => r.part), true)}}${plain(run.slice(to))}`;
      }
      run = [];
    };
    for (const child of node.children) {
      const part = inline(child);
      if (part) run.push({ node: child, part });
      else {
        flush();
        out += gen(child);
      }
    }
    flush();
    return out + close;
  }

  /** The lookup for a sentence, one for each way its choices can go. */
  function message(parts: Part[], jsx: boolean, count?: string): string {
    const at = parts.findIndex(function choice(p: Part): boolean { return p.kind === 'choice' || (p.kind === 'tag' && p.children.some(choice)); });
    if (at >= 0) {
      const spread = (take: 'yes' | 'no'): { parts: Part[]; test: string; count?: string } => {
        let test = '', n: string | undefined;
        const walk = (list: Part[]): Part[] => list.flatMap((p) => {
          if (test) return [p];
          if (p.kind === 'tag') return [{ ...p, children: walk(p.children) }];
          if (p.kind !== 'choice') return [p];
          [test, n] = [p.test, p.count];
          return p[take];
        });
        const next = walk(parts);
        // The same test further on goes the same way.
        const same = (list: Part[]): Part[] => list.flatMap((p) => (p.kind === 'choice' && p.test === test ? p[take] : p.kind === 'tag' ? [{ ...p, children: same(p.children) }] : [p]));
        return { parts: same(next), test, count: n };
      };
      const choices = (list: Part[]): Set<string> => new Set(list.flatMap((p) => (p.kind === 'choice' ? [p.test, ...choices(p.yes), ...choices(p.no)] : p.kind === 'tag' ? [...choices(p.children)] : [])));
      if (2 ** choices(parts).size <= MAX_VARIANTS || count !== undefined) {
        const yes = spread('yes'), no = spread('no');
        return `(${yes.test} ? ${message(yes.parts, jsx, yes.count ?? count)} : ${message(no.parts, jsx, no.count ?? count)})`;
      }
      const settle = (list: Part[], first: { left: boolean }): Part[] => list.map((p) => {
        if (p.kind === 'tag') return { ...p, children: settle(p.children, first) };
        if (p.kind !== 'choice') return p;
        if (p.count && first.left) return (first.left = false), p; // keep the plural whole
        return { kind: 'value', code: `(${p.test} ? ${p.yes.length ? message(p.yes, jsx) : "''"} : ${p.no.length ? message(p.no, jsx) : "''"})`, source: '…' };
      });
      return message(settle(parts, { left: true }), jsx, count);
    }
    const values: string[] = [], tags: string[] = [];
    const write = (list: Part[]): string => list.map((p) => {
      if (p.kind === 'text') return p.text.replace(/[{}]/g, (c) => `{'${c}'}`);
      if (p.kind === 'value') return `{${values.push(p.code) - 1}}`;
      if (p.kind !== 'tag') return '';
      const i = tags.push(p.code) - 1;
      return `<${i}>${write(p.children)}</${i}>`;
    }).join('');
    const whole = write(parts);
    const text = whole.trim();
    // A space at either end belongs to what is beside the sentence.
    const [before, after] = [whole.slice(0, whole.length - whole.trimStart().length), whole.slice(whole.trimEnd().length)];
    if (!WORDS.test(text.replace(/<\/?\d+>|\{\d+\}/g, ''))) return jsx ? `<>${parts.map(plainPart).join('')}</>` : `\`${parts.map((p) => (p.kind === 'text' ? p.text.replace(/[`\\$]/g, '\\$&') : p.kind === 'value' ? `\${${p.code}}` : '')).join('')}\``;
    used = true;
    messages.push({ text, plural: count !== undefined });
    const args = [JSON.stringify(text)];
    if (values.length || count !== undefined || tags.length) args.push(`[${values.join(', ')}]`);
    if (jsx && (tags.length || values.length)) args.push(`[${tags.join(', ')}]`);
    if (count !== undefined) {
      if (!(jsx && (tags.length || values.length))) args.push('[]');
      args.push(count);
    }
    const call = `${jsx && (tags.length || values.length) ? '__tx' : '__t'}(${args.join(', ')})`;
    if (!before && !after) return call;
    return jsx ? `<>{${JSON.stringify(before)}}{${call}}{${JSON.stringify(after)}}</>` : `(${JSON.stringify(before)} + ${call} + ${JSON.stringify(after)})`;
  }
  const plainPart = (p: Part): string => (p.kind === 'text' ? (p.text ? `{${JSON.stringify(p.text)}}` : '') : p.kind === 'value' ? `{${p.code}}` : p.kind === 'tag' ? p.code.replace(/<\/[^<]*>$/, (end) => p.children.map(plainPart).join('') + end) : '');

  // Statement by statement, each padded to its old number of lines so errors still point at the right one.
  let out = '';
  let at = 0;
  for (const s of source.statements) {
    const start = s.getStart(source);
    const made = gen(s);
    const lines = (x: string) => x.split('\n').length;
    out += code.slice(at, start) + made + '\n'.repeat(Math.max(0, lines(code.slice(start, s.end)) - lines(made)));
    at = s.end;
  }
  out += code.slice(at);
  return { code: used ? `import { t as __t, tx as __tx } from '/src/i18n/index.ts';${out}` : code, messages };
}

export function i18n(): Plugin {
  return {
    name: 'trace-i18n',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0];
      if (!/\/src\/.*\.tsx?$/.test(file) || /\/src\/i18n\/|\.test\.|node_modules/.test(file)) return null;
      return { code: translatable(code, file).code, map: null };
    },
  };
}

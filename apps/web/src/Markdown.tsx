import { tr } from './i18n';
import { Fragment, type ReactNode } from 'react';

/**
 * A small Markdown renderer for Docs that builds React elements (never raw HTML), so a page can't
 * run script. It knows GitHub's flavour (tables, task lists, strikethrough, autolinks, callouts
 * written as `> [!NOTE]`) plus Trace's own pieces, which the caller draws:
 *  - refs such as WEB-12, WEB-TC-4 and WEB-DOC-3 (`renderRef`);
 *  - `[[Page title]]` links (`renderPageLink`);
 *  - fenced ```tql and ```release blocks (`renderBlock`).
 */
export interface MarkdownHooks {
  renderRef?: (ref: string, key: string) => ReactNode;
  renderPageLink?: (title: string, label: string, key: string) => ReactNode;
  renderBlock?: (lang: string, text: string, key: string) => ReactNode | null;
  /** A file on the page, written `![alt](attachment:ID)` (a picture) or `[name](attachment:ID)`. */
  renderAttachment?: (id: string, label: string, image: boolean, key: string) => ReactNode;
  /** Where an outside link goes in Trace instead: a copied Confluence page, an imported Jira issue or a copied file. */
  linkTarget?: (href: string) => LinkTarget | undefined;
  /** Draws such a link; `label` is the link's own text, or null for a bare address. */
  renderTarget?: (target: LinkTarget, label: ReactNode | null, key: string) => ReactNode;
  /** A person, written `@[Name](user:ID)`. */
  renderMention?: (id: string, name: string, key: string) => ReactNode;
  /** A task's checkbox was clicked; `line` is its 0-based line in the source. */
  onToggleTask?: (line: number, done: boolean) => void;
}

/** A Trace page, work item or file that an Atlassian link has a copy in. */
export interface LinkTarget {
  kind: 'page' | 'item' | 'file';
  ref: string;
  title: string;
}

export interface Heading {
  level: number;
  text: string;
  id: string;
}

type Block =
  | { t: 'h'; level: number; text: string; id: string }
  | { t: 'p'; text: string }
  | { t: 'code'; lang: string; text: string }
  | { t: 'quote'; kind: string; lines: string[]; start: number }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { t: 'table'; head: string[]; align: ('left' | 'center' | 'right' | null)[]; rows: string[][] }
  | { t: 'hr' };

interface ListItem {
  text: string;
  /** null when not a task. */
  done: boolean | null;
  line: number;
  children: Block[];
}

export const slug = (s: string) =>
  s.toLowerCase().replace(/[`*_~[\]()]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'section';

const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const FENCE = /^\s*(```+|~~~+)\s*([\w-]*)/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const splitRow = (l: string) => l.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

/** Parses lines [from, to) into blocks; `offset` is the source line of `lines[0]`. */
function parse(lines: string[], offset = 0): Block[] {
  const out: Block[] = [];
  const ids = new Map<string, number>();
  const headingId = (text: string) => {
    const base = slug(text);
    const n = ids.get(base) ?? 0;
    ids.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const close = fence[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(close)) body.push(lines[i++]);
      i++;
      out.push({ t: 'code', lang: fence[2].toLowerCase(), text: body.join('\n') });
      continue;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      out.push({ t: 'h', level: h[1].length, text: h[2], id: headingId(h[2]) });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push({ t: 'hr' });
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const start = i;
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*> ?/, ''));
      const callout = /^\[!(NOTE|INFO|TIP|WARNING|DANGER|CAUTION|IMPORTANT|SUCCESS)\]\s*$/i.exec(body[0] ?? '');
      out.push({ t: 'quote', kind: callout ? callout[1].toLowerCase() : '', lines: callout ? body.slice(1) : body, start: offset + start + (callout ? 1 : 0) });
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null));
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(splitRow(lines[i++]));
      out.push({ t: 'table', head, align, rows });
      continue;
    }
    const li = LIST.exec(line);
    if (li) {
      const indent = li[1].length;
      const ordered = /\d/.test(li[2]);
      const items: ListItem[] = [];
      while (i < lines.length) {
        const m = LIST.exec(lines[i]);
        if (!m || m[1].length !== indent || /\d/.test(m[2]) !== ordered) break;
        const task = /^\[( |x|X)\]\s+(.*)$/.exec(m[3]) ?? /^\[( |x|X)\]$/.exec(m[3]);
        const item: ListItem = { text: task ? task[2] ?? '' : m[3], done: task ? task[1] !== ' ' : null, line: offset + i, children: [] };
        i++;
        // Deeper lines (more indented list items, or continuation text) belong to this item.
        const start = i;
        while (i < lines.length && lines[i].trim() && (/^\s*/.exec(lines[i])![0].length > indent)) i++;
        if (i > start) item.children = parse(lines.slice(start, i).map((l) => l.slice(Math.min(indent + 2, /^\s*/.exec(l)![0].length))), offset + start);
        items.push(item);
        while (i < lines.length && !lines[i].trim() && LIST.exec(lines[i + 1] ?? '')?.[1].length === indent) i++;
      }
      out.push({ t: 'list', ordered, start: ordered ? parseInt(li[2], 10) : 1, items });
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length && lines[i].trim() && !FENCE.test(lines[i]) && !/^#{1,6}\s/.test(lines[i]) && !/^\s*>/.test(lines[i])
      && !(para.length && LIST.test(lines[i])) && !(lines[i].includes('|') && TABLE_SEP.test(lines[i + 1] ?? ''))
    ) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    out.push({ t: 'p', text: para.join('\n') });
  }
  return out;
}

/** The headings of a page, for its table of contents. */
export function headings(source: string): Heading[] {
  const walk = (blocks: Block[]): Heading[] => blocks.flatMap((b) => (b.t === 'h' ? [{ level: b.level, text: b.text, id: b.id }] : []));
  return walk(parse(source.split('\n')));
}

const REF = /(?<![\w-])([A-Z][A-Z0-9]{1,9}-(?:(?:TC|DOC|RUN)-)?\d{1,9})(?![\w-])/;
const ATTACHMENT = /^attachment:([0-9a-f-]{36})$/i;
const SAFE_URL = /^(https?:\/\/|mailto:|#|\/)/i;

/** Inline Markdown: code, links, emphasis, refs and [[page]] links. */
function inline(text: string, hooks: MarkdownHooks, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let n = 0;
  const k = () => `${key}.${n++}`;
  // An Atlassian link with a copy in Trace goes there instead.
  const toTrace = (href: string, label: ReactNode | null) => {
    const t = hooks.linkTarget?.(href);
    return t && hooks.renderTarget ? hooks.renderTarget(t, label, k()) : null;
  };
  const rules: { re: RegExp; make: (m: RegExpExecArray) => ReactNode }[] = [
    { re: /^`([^`]+)`/, make: (m) => <code key={k()}>{m[1]}</code> },
    { re: /^\\([\\`*_{}[\]()#+\-.!|~>])/, make: (m) => m[1] },
    {
      re: /^!\[([^\]]*)\]\((\S+?)(?:\s+"[^"]*")?\)/,
      make: (m) => {
        const file = ATTACHMENT.exec(m[2]);
        if (file) return hooks.renderAttachment ? hooks.renderAttachment(file[1], m[1], true, k()) : m[1];
        const copy = hooks.linkTarget?.(m[2]);
        if (copy?.kind === 'file' && hooks.renderAttachment) return hooks.renderAttachment(copy.ref, m[1], true, k());
        return /^https?:\/\//i.test(m[2]) ? <img key={k()} src={m[2]} alt={m[1]} loading="lazy" /> : m[0];
      },
    },
    {
      re: /^@\[([^\]\n]{1,200})\]\(user:([0-9a-f-]{36})\)/i,
      make: (m) => hooks.renderMention?.(m[2].toLowerCase(), m[1], k()) ?? <span key={k()} className="dx-mention">@{m[1]}</span>,
    },
    { re: /^\[\[([^\]\n|]{1,200})(?:\|([^\]\n]*))?\]\]/, make: (m) => (hooks.renderPageLink ? hooks.renderPageLink(m[1].trim(), (m[2] ?? m[1]).trim(), k()) : m[2] ?? m[1]) },
    {
      // A target may hold one level of brackets, as Confluence's #Release-238---(V-4.60.19) anchors do.
      re: /^\[([^\]]+)\]\(((?:[^\s()]|\([^\s()]*\))+?)(?:\s+"[^"]*")?\)/,
      make: (m) => {
        const ref = REF.exec(m[2]);
        if (ref && ref[0] === m[2] && hooks.renderRef) return hooks.renderRef(m[2], k());
        const file = ATTACHMENT.exec(m[2]);
        if (file) return hooks.renderAttachment ? hooks.renderAttachment(file[1], m[1], false, k()) : m[1];
        // Confluence often writes the address itself as the text: then the page's title reads better.
        // When the text is the address itself, or an issue key from elsewhere (PE-12), Trace's own name for it reads better.
        const copy = toTrace(m[2], /^https?:\/\/|^[A-Z][A-Z0-9_]*-\d+$/.test(m[1].trim()) ? null : inline(m[1], hooks, `${key}.l${n}`));
        if (copy) return copy;
        return SAFE_URL.test(m[2]) ? <a key={k()} href={m[2]} target={m[2].startsWith('#') ? undefined : '_blank'} rel="noreferrer">{inline(m[1], hooks, k())}</a> : m[1];
      },
    },
    { re: /^<(https?:\/\/[^\s>]+)>/, make: (m) => toTrace(m[1], null) ?? <a key={k()} href={m[1]} target="_blank" rel="noreferrer">{m[1]}</a> },
    { re: /^https?:\/\/[^\s<]+[^\s<.,:;"')\]]/, make: (m) => toTrace(m[0], null) ?? <a key={k()} href={m[0]} target="_blank" rel="noreferrer">{m[0]}</a> },
    { re: /^(\*\*|__)(?=\S)([\s\S]+?\S)\1/, make: (m) => <strong key={k()}>{inline(m[2], hooks, k())}</strong> },
    { re: /^~~(?=\S)([\s\S]+?\S)~~/, make: (m) => <del key={k()}>{inline(m[1], hooks, k())}</del> },
    { re: /^(\*|_)(?=\S)([\s\S]+?\S)\1(?![\w*])/, make: (m) => <em key={k()}>{inline(m[2], hooks, k())}</em> },
    { re: /^==(?=\S)([\s\S]+?\S)==/, make: (m) => <mark key={k()}>{inline(m[1], hooks, k())}</mark> },
    { re: /^\n/, make: () => <br key={k()} /> },
  ];
  let plain = '';
  const flush = () => {
    if (plain) out.push(plain);
    plain = '';
  };
  let prev = '';
  while (rest) {
    let hit = false;
    // Refs: only at a word boundary.
    if (!/[\w-]/.test(prev)) {
      const m = REF.exec(rest);
      if (m && m.index === 0 && hooks.renderRef) {
        flush();
        out.push(hooks.renderRef(m[1], k()));
        rest = rest.slice(m[0].length);
        prev = m[0].slice(-1);
        continue;
      }
    }
    if (/[`\\![<h*_~=@\n]/.test(rest[0])) {
      for (const r of rules) {
        if (r.re.source.startsWith('^https') && /\w/.test(prev)) continue;
        if ((r.re.source.startsWith('^(\\*|_)') || r.re.source.startsWith('^(\\*\\*|__)')) && rest[0] === '_' && /\w/.test(prev)) continue;
        const m = r.re.exec(rest);
        if (m) {
          flush();
          out.push(r.make(m));
          rest = rest.slice(m[0].length);
          prev = m[0].slice(-1);
          hit = true;
          break;
        }
      }
    }
    if (!hit) {
      plain += rest[0];
      prev = rest[0];
      rest = rest.slice(1);
    }
  }
  flush();
  return out;
}

const CALLOUT_LABEL: Record<string, string> = {
  note: tr('Note'), info: tr('Info'), tip: tr('Tip'), success: tr('Success'), warning: tr('Warning'), caution: tr('Caution'), danger: tr('Danger'), important: tr('Important'),
};

function render(blocks: Block[], hooks: MarkdownHooks, key: string): ReactNode[] {
  return blocks.map((b, i) => {
    const k = `${key}-${i}`;
    switch (b.t) {
      case 'h': {
        const H = `h${Math.min(b.level + 1, 6)}` as 'h2';
        return <H key={k} id={b.id} className={`md-h${b.level}`}>{inline(b.text, hooks, k)}</H>;
      }
      case 'p':
        return <p key={k}>{inline(b.text, hooks, k)}</p>;
      case 'hr':
        return <hr key={k} />;
      case 'code': {
        const live = hooks.renderBlock?.(b.lang, b.text, k);
        if (live) return <Fragment key={k}>{live}</Fragment>;
        return (
          <pre key={k} className="md-code" data-lang={b.lang || undefined}>
            <code>{b.text}</code>
          </pre>
        );
      }
      case 'quote': {
        const inner = render(parse(b.lines, b.start), hooks, k);
        if (!b.kind) return <blockquote key={k}>{inner}</blockquote>;
        return (
          <aside key={k} className={`md-callout ${b.kind}`} role="note">
            <b className="md-callout-label">{CALLOUT_LABEL[b.kind] ?? b.kind}</b>
            {inner}
          </aside>
        );
      }
      case 'table':
        return (
          <div key={k} className="md-table-wrap">
            <table className="md-table">
              <thead>
                <tr>{b.head.map((c, j) => <th key={j} style={{ textAlign: b.align[j] ?? undefined }}>{inline(c, hooks, `${k}h${j}`)}</th>)}</tr>
              </thead>
              <tbody>
                {b.rows.map((r, ri) => (
                  <tr key={ri}>{b.head.map((_, j) => <td key={j} style={{ textAlign: b.align[j] ?? undefined }}>{inline(r[j] ?? '', hooks, `${k}r${ri}c${j}`)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case 'list': {
        const L = b.ordered ? 'ol' : 'ul';
        const tasks = b.items.some((it) => it.done !== null);
        return (
          <L key={k} start={b.ordered && b.start !== 1 ? b.start : undefined} className={tasks ? 'md-tasks' : undefined}>
            {b.items.map((it, j) => (
              <li key={j} className={it.done === null ? undefined : it.done ? 'task done' : 'task'}>
                {it.done !== null && (
                  <input
                    type="checkbox"
                    checked={it.done}
                    disabled={!hooks.onToggleTask}
                    aria-label={it.done ? 'Mark as not done' : 'Mark as done'}
                    onChange={(e) => hooks.onToggleTask?.(it.line, e.target.checked)}
                  />
                )}
                <span className="md-li">{inline(it.text, hooks, `${k}.${j}`)}</span>
                {it.children.length > 0 && render(it.children, hooks, `${k}.${j}c`)}
              </li>
            ))}
          </L>
        );
      }
    }
  });
}

export function Markdown({ source, hooks = {}, className }: { source: string; hooks?: MarkdownHooks; className?: string }) {
  return <div className={`md ${className ?? ''}`}>{render(parse(source.split('\n')), hooks, 'b')}</div>;
}

/** Ticks or unticks the task on a line of the source. */
export function toggleTask(source: string, line: number, done: boolean): string {
  const lines = source.split('\n');
  lines[line] = lines[line].replace(/^(\s*(?:[-*+]|\d{1,9}[.)])\s+)\[( |x|X)\]/, `$1[${done ? 'x' : ' '}]`);
  return lines.join('\n');
}

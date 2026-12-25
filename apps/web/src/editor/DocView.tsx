import { tr } from '../i18n';
import { Fragment, type CSSProperties, type ReactNode } from 'react';
import { type MarkdownHooks, slug } from '../Markdown';
import './blocks.css';
import { formatDate, macroLabel } from './format';

/**
 * Draws a structured page (the editor's document) for reading. It is plain React with no editor
 * code, so reading a page stays light, and it shows refs, page links, files and live blocks
 * through the same hooks the Markdown reader uses.
 */

export interface PmJson {
  type: string;
  attrs?: Record<string, any>;
  content?: PmJson[];
  marks?: { type: string; attrs?: Record<string, any> }[];
  text?: string;
}

const REF = /(?<![\w-])[A-Z][A-Z0-9]{1,9}-(?:(?:TC|DOC|RUN)-)?\d{1,9}(?![\w-])/g;
const ATTACHMENT = /^attachment:([0-9a-f-]{36})$/i;
const SAFE_URL = /^(https?:\/\/|mailto:|#|\/)/i;
const CALLOUT_LABEL: Record<string, string> = {
  note: tr('Note'), info: tr('Info'), tip: tr('Tip'), success: tr('Success'), warning: tr('Warning'), caution: tr('Caution'), danger: tr('Danger'), important: tr('Important'),
};

const textOf = (n: PmJson): string => (n.type === 'text' ? n.text ?? '' : (n.content ?? []).map(textOf).join(''));

/** Headings with the ids the table of contents links to, in page order. */
export function docHeadings(doc: PmJson): { level: number; text: string; id: string }[] {
  const seen = new Map<string, number>();
  const out: { level: number; text: string; id: string }[] = [];
  const walk = (n: PmJson) => {
    if (n.type === 'heading') {
      const text = textOf(n);
      const base = slug(text);
      const k = seen.get(base) ?? 0;
      seen.set(base, k + 1);
      out.push({ level: Number(n.attrs?.level) || 2, text, id: k ? `${base}-${k}` : base });
      return;
    }
    if (n.type !== 'codeBlock') (n.content ?? []).forEach(walk);
  };
  walk(doc);
  return out;
}

/** A copy of the document with the task at `path` ticked or unticked. */
export function setTask(doc: PmJson, path: number[], done: boolean): PmJson {
  const copy: PmJson = structuredClone(doc);
  let n: PmJson | undefined = copy;
  for (const i of path) n = n?.content?.[i];
  if (n?.type === 'taskItem') n.attrs = { ...n.attrs, checked: done };
  return copy;
}

export function DocView({ doc, hooks = {}, onToggleTask, className }: {
  doc: PmJson;
  hooks?: MarkdownHooks;
  /** A task's box was clicked; `path` is where it is in the document. */
  onToggleTask?: (path: number[], done: boolean) => void;
  className?: string;
}) {
  const heads = docHeadings(doc);
  let h = 0;
  const key = (path: number[]) => path.join('.');

  const inline = (nodes: PmJson[] = [], path: number[]): ReactNode[] => nodes.map((n, i) => {
    const p = [...path, i];
    const k = key(p);
    switch (n.type) {
      case 'text':
        return <Fragment key={k}>{marked(n, k)}</Fragment>;
      case 'hardBreak':
        return <br key={k} />;
      case 'pageLink':
        return hooks.renderPageLink ? <Fragment key={k}>{hooks.renderPageLink(n.attrs?.title ?? '', n.attrs?.label || n.attrs?.title || '', k)}</Fragment> : <span key={k}>{n.attrs?.label || n.attrs?.title}</span>;
      case 'image': {
        const src = String(n.attrs?.src ?? '');
        const file = ATTACHMENT.exec(src);
        const style = n.attrs?.width ? { width: `${n.attrs.width}%` } : undefined;
        const copy = file ? undefined : hooks.linkTarget?.(src);
        const img = file || copy?.kind === 'file'
          ? hooks.renderAttachment?.(file ? file[1] : copy!.ref, n.attrs?.alt ?? '', true, k)
          : /^https?:\/\//i.test(src) ? <img src={src} alt={n.attrs?.alt ?? ''} loading="lazy" /> : null;
        return <span key={k} className="dv-img" style={style}>{img}</span>;
      }
      case 'status':
        return <span key={k} className={`dx-status ${n.attrs?.color ?? 'neutral'}`}>{String(n.attrs?.text ?? '').toUpperCase()}</span>;
      case 'date':
        return <time key={k} className="dx-date" dateTime={n.attrs?.date}>{formatDate(n.attrs?.date ?? '')}</time>;
      case 'mention':
        return <span key={k} className="dx-mention">{n.attrs?.label}</span>;
      case 'macroInline':
        return <span key={k} className="dx-macro inline" title={macroLabel(n.attrs ?? {})}>{n.attrs?.name}</span>;
      default:
        return <Fragment key={k}>{inline(n.content, p)}</Fragment>;
    }
  });

  /** Text with its marks; refs in plain text become live chips. */
  const marked = (n: PmJson, k: string): ReactNode => {
    const marks = n.marks ?? [];
    const code = marks.some((m) => m.type === 'code');
    const link = marks.find((m) => m.type === 'link');
    let out: ReactNode = code || link ? n.text : refs(n.text ?? '', k);
    for (const m of marks) {
      if (m.type === 'bold') out = <strong>{out}</strong>;
      else if (m.type === 'italic') out = <em>{out}</em>;
      else if (m.type === 'strike') out = <del>{out}</del>;
      else if (m.type === 'underline') out = <u>{out}</u>;
      else if (m.type === 'code') out = <code>{out}</code>;
      else if (m.type === 'subscript') out = <sub>{out}</sub>;
      else if (m.type === 'superscript') out = <sup>{out}</sup>;
      else if (m.type === 'highlight') out = <mark style={m.attrs?.color ? { background: m.attrs.color } : undefined}>{out}</mark>;
      else if (m.type === 'textStyle' && m.attrs?.color) out = <span style={{ color: m.attrs.color }}>{out}</span>;
    }
    if (link) {
      const href = String(link.attrs?.href ?? '');
      const file = ATTACHMENT.exec(href);
      if (file) return hooks.renderAttachment ? hooks.renderAttachment(file[1], n.text ?? '', false, k) : n.text;
      // An Atlassian link with a copy in Trace goes there instead.
      const copy = hooks.linkTarget?.(href);
      if (copy && hooks.renderTarget) return hooks.renderTarget(copy, /^https?:\/\/|^[A-Z][A-Z0-9_]*-\d+$/.test((n.text ?? '').trim()) ? null : out, k);
      if (SAFE_URL.test(href)) return <a href={href} target={href.startsWith('#') ? undefined : '_blank'} rel="noreferrer">{out}</a>;
    }
    return out;
  };

  const refs = (text: string, k: string): ReactNode => {
    if (!hooks.renderRef) return text;
    const parts: ReactNode[] = [];
    let at = 0;
    for (const m of text.matchAll(REF)) {
      if (m.index! > at) parts.push(text.slice(at, m.index));
      parts.push(hooks.renderRef(m[0], `${k}r${m.index}`));
      at = m.index! + m[0].length;
    }
    if (!parts.length) return text;
    if (at < text.length) parts.push(text.slice(at));
    return <>{parts}</>;
  };

  const blocks = (nodes: PmJson[] = [], path: number[]): ReactNode[] => nodes.map((n, i) => block(n, [...path, i]));

  const block = (n: PmJson, p: number[]): ReactNode => {
    const k = key(p);
    const align = n.attrs?.textAlign && n.attrs.textAlign !== 'left' ? ({ textAlign: n.attrs.textAlign } as CSSProperties) : undefined;
    switch (n.type) {
      case 'paragraph':
        return <p key={k} style={align}>{inline(n.content, p)}</p>;
      case 'heading': {
        const level = Math.min(Number(n.attrs?.level) || 2, 6);
        const H = `h${Math.min(level + 1, 6)}` as 'h2';
        const id = heads[h++]?.id;
        return <H key={k} id={id} className={`md-h${level}`} style={align}>{inline(n.content, p)}</H>;
      }
      case 'blockquote':
        return <blockquote key={k}>{blocks(n.content, p)}</blockquote>;
      case 'callout': {
        const kind = n.attrs?.kind ?? 'info';
        const style = n.attrs?.color ? ({ background: n.attrs.color, borderColor: 'transparent' } as CSSProperties) : undefined;
        return (
          <aside key={k} className={`md-callout ${kind}${n.attrs?.icon ? ' has-icon' : ''}`} role="note" style={style} data-icon={n.attrs?.icon ?? undefined}>
            <b className="md-callout-label">{CALLOUT_LABEL[kind] ?? kind}</b>
            {blocks(n.content, p)}
          </aside>
        );
      }
      case 'codeBlock': {
        const lang = String(n.attrs?.language ?? '');
        const text = textOf(n);
        const live = hooks.renderBlock?.(lang, text, k);
        if (live) return <Fragment key={k}>{live}</Fragment>;
        return <pre key={k} className="md-code" data-lang={lang || undefined}><code>{text}</code></pre>;
      }
      case 'horizontalRule':
        return <hr key={k} />;
      case 'bulletList':
        return <ul key={k}>{blocks(n.content, p)}</ul>;
      case 'orderedList':
        return <ol key={k} start={n.attrs?.start && n.attrs.start !== 1 ? n.attrs.start : undefined}>{blocks(n.content, p)}</ol>;
      case 'listItem':
        return <li key={k}>{listBody(n, p)}</li>;
      case 'taskList':
        return <ul key={k} className="md-tasks">{blocks(n.content, p)}</ul>;
      case 'taskItem': {
        const done = !!n.attrs?.checked;
        return (
          <li key={k} className={done ? 'task done' : 'task'}>
            <input type="checkbox" checked={done} disabled={!onToggleTask} aria-label={done ? 'Mark as not done' : 'Mark as done'} onChange={(e) => onToggleTask?.(p, e.target.checked)} />
            <span className="md-li">{n.content?.[0] ? inline(n.content[0].content, [...p, 0]) : null}</span>
            {blocks(n.content?.slice(1), p).map((b, j) => <Fragment key={j}>{b}</Fragment>)}
          </li>
        );
      }
      case 'decisionList':
        return <ul key={k} className="dx-decisions">{blocks(n.content, p)}</ul>;
      case 'decisionItem':
        return <li key={k} data-decided={String(n.attrs?.decided !== false)}>{inline(n.content?.[0]?.content, [...p, 0])}</li>;
      case 'table':
        return (
          <div key={k} className="md-table-wrap">
            <table className="md-table dv-table">
              <tbody>{blocks(n.content, p)}</tbody>
            </table>
          </div>
        );
      case 'tableRow':
        return <tr key={k}>{blocks(n.content, p)}</tr>;
      case 'tableHeader':
      case 'tableCell': {
        const C = n.type === 'tableHeader' ? 'th' : 'td';
        const style: CSSProperties = {};
        if (n.attrs?.background) style.background = n.attrs.background;
        if (Array.isArray(n.attrs?.colwidth) && n.attrs.colwidth[0]) style.width = n.attrs.colwidth.reduce((a: number, b: number) => a + b, 0);
        return <C key={k} colSpan={n.attrs?.colspan > 1 ? n.attrs?.colspan : undefined} rowSpan={n.attrs?.rowspan > 1 ? n.attrs?.rowspan : undefined} style={style}>{blocks(n.content, p)}</C>;
      }
      case 'details':
        return (
          <details key={k} className="dx-details">
            <summary>{inline(n.content?.[0]?.content, [...p, 0])}</summary>
            <div className="dx-details-body">{blocks(n.content?.[1]?.content, [...p, 1])}</div>
          </details>
        );
      case 'columns': {
        const widths = (n.content ?? []).map((c) => Number(c.attrs?.width) || 1);
        return (
          <div key={k} className="dx-columns" style={{ gridTemplateColumns: widths.map((w) => `${w}fr`).join(' ') }}>
            {(n.content ?? []).map((c, i) => <div key={i} className="dx-column">{blocks(c.content, [...p, i])}</div>)}
          </div>
        );
      }
      case 'macro':
        if (n.attrs?.name === 'toc') {
          const max = Number(n.attrs?.params?.maxLevel) || 3;
          const shown = heads.filter((x) => x.level <= max);
          const top = Math.min(...shown.map((x) => x.level));
          return (
            <nav key={k} className="dx-toc" aria-label="Contents">
              <div className="dx-toc-title">Contents</div>
              <ul>{shown.map((x) => <li key={x.id} style={{ marginLeft: (x.level - top) * 14 }}><a href={`#${x.id}`}>{x.text}</a></li>)}</ul>
            </nav>
          );
        }
        return <div key={k} className="dx-macro">{macroLabel(n.attrs ?? {})}</div>;
      case 'image':
      case 'text':
        return <p key={k}>{inline([n], p.slice(0, -1))}</p>;
      default:
        return <Fragment key={k}>{blocks(n.content, p)}</Fragment>;
    }
  };

  /** A list item: its first paragraph inline, as the Markdown reader draws it. */
  const listBody = (n: PmJson, p: number[]) => {
    const [first, ...rest] = n.content ?? [];
    return (
      <>
        {first?.type === 'paragraph' ? <span className="md-li">{inline(first.content, [...p, 0])}</span> : first && block(first, [...p, 0])}
        {rest.map((c, i) => block(c, [...p, i + 1]))}
      </>
    );
  };

  return <div className={`md dv ${className ?? ''}`}>{blocks(doc.content, [])}</div>;
}

const RICH_NODES = new Set(['columns', 'column', 'details', 'detailsSummary', 'detailsContent', 'status', 'date', 'mention', 'decisionList', 'decisionItem', 'macro', 'macroInline']);
const RICH_MARKS = new Set(['textStyle', 'underline', 'subscript', 'superscript']);

/**
 * True when a document holds something its Markdown copy can't: then the page keeps the document
 * itself. Plain pages stay Markdown alone, as they always were.
 */
export function needsContent(n: PmJson): boolean {
  if (RICH_NODES.has(n.type)) return true;
  const a = n.attrs ?? {};
  if ((a.textAlign && a.textAlign !== 'left') || a.colspan > 1 || a.rowspan > 1 || a.background || (Array.isArray(a.colwidth) && a.colwidth.some(Boolean))) return true;
  if ((n.type === 'callout' && (a.color || a.icon)) || (n.type === 'image' && a.width) || (n.type === 'heading' && a.level > 4)) return true;
  if (n.marks?.some((m) => RICH_MARKS.has(m.type) || (m.type === 'highlight' && m.attrs?.color))) return true;
  return (n.content ?? []).some(needsContent);
}

/** Whether two documents are the same, whatever order their keys are in (the server's jsonb sorts them). */
export function sameDoc(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a == null && b == null;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => sameDoc(x, (b as unknown[])[i]));
  const ra = a as Record<string, unknown>, rb = b as Record<string, unknown>;
  const ka = Object.keys(ra).filter((k) => ra[k] !== undefined), kb = Object.keys(rb).filter((k) => rb[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => sameDoc(ra[k], rb[k]));
}

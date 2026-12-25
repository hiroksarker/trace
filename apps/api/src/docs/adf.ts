import { REF } from './docs.js';

/**
 * Confluence pages as Trace's structured page format.
 *
 * Confluence's editor is built on ProseMirror and stores pages as ADF, which is ProseMirror JSON
 * with Atlassian's node names. Trace's editor (Tiptap) is ProseMirror too, so a page can come
 * across almost node for node: expands, column layouts, merged table cells and cell colours,
 * status lozenges, dates, mentions, text colours and panels keep their shape instead of being
 * flattened to Markdown. The Markdown copy (adfToMarkdown) is still kept for search and history.
 */

export interface PmNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PmNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
}

/** A file on the page, matched to the copy Trace keeps. */
export type MediaFile = { id: string; name: string; image: boolean } | { missing: string } | null;

export interface AdfDocHooks {
  /** The Trace copy of a picture or file (its media attrs). */
  media?: (attrs: Record<string, any>) => MediaFile;
  /** A Trace ref (such as WEB-DOC-4) for a link to a page that was copied, or null to keep the address. */
  link?: (url: string) => string | null;
}

/** Matches a media node to a copied attachment, by its file id or else its name. */
export function mediaFile(
  attrs: Record<string, any>,
  files: { id: string; name: string; mime: string; fileId: string | null }[],
): MediaFile {
  const name = String(attrs.__fileName ?? attrs.alt ?? '');
  const f = files.find((x) => attrs.id && x.fileId === attrs.id) ?? (name ? files.find((x) => x.name === name) : undefined);
  if (!f) return name ? { missing: name } : null;
  return { id: f.id, name: f.name, image: f.mime.startsWith('image/') };
}

const PANEL: Record<string, string> = { info: 'info', note: 'note', success: 'success', warning: 'warning', error: 'danger', tip: 'tip', custom: 'note' };
const STATUS_COLORS = new Set(['neutral', 'purple', 'blue', 'red', 'yellow', 'green']);
const SAFE_URL = /^(https?:|mailto:)/i;

const text = (t: string, marks?: PmNode['marks']): PmNode => (marks?.length ? { type: 'text', text: t, marks } : { type: 'text', text: t });
const para = (content: PmNode[] = []): PmNode => (content.length ? { type: 'paragraph', content } : { type: 'paragraph' });

/** Atlassian document format to the page format Trace's editor reads. */
export function adfToDoc(adf: unknown, hooks: AdfDocHooks = {}): PmNode {
  const doc = adf && typeof adf === 'object' ? (adf as any) : { type: 'doc', content: [] };
  const content = blocks(doc.content ?? [], hooks);
  return { type: 'doc', content: content.length ? content : [para()] };
}

/** Block nodes: inline runs that sit straight in a block container are wrapped in paragraphs. */
function blocks(nodes: any[], hooks: AdfDocHooks): PmNode[] {
  const out: PmNode[] = [];
  let run: PmNode[] = [];
  const flush = () => {
    if (run.length) out.push(para(run));
    run = [];
  };
  for (const n of nodes) {
    const b = block(n, hooks);
    for (const x of b) {
      if (isInline(x)) run.push(x);
      else {
        flush();
        out.push(x);
      }
    }
  }
  flush();
  return out;
}

const isInline = (n: PmNode) => ['text', 'hardBreak', 'mention', 'date', 'status', 'pageLink', 'macroInline', 'image'].includes(n.type);

function block(n: any, hooks: AdfDocHooks): PmNode[] {
  if (!n || typeof n !== 'object') return [];
  const kids = () => blocks(n.content ?? [], hooks);
  const nonEmpty = (c: PmNode[]) => (c.length ? c : [para()]);
  switch (n.type) {
    case 'paragraph': {
      const align = alignment(n);
      const p = para(inlines(n.content ?? [], hooks));
      return [align ? { ...p, attrs: { textAlign: align } } : p];
    }
    case 'heading': {
      const align = alignment(n);
      const level = Math.min(Math.max(Number(n.attrs?.level) || 2, 1), 6);
      return [{ type: 'heading', attrs: { level, ...(align ? { textAlign: align } : {}) }, content: inlines(n.content ?? [], hooks) }];
    }
    case 'blockquote':
      return [{ type: 'blockquote', content: nonEmpty(kids()) }];
    case 'panel': {
      const kind = PANEL[n.attrs?.panelType] ?? 'info';
      const attrs: Record<string, unknown> = { kind };
      if (n.attrs?.panelType === 'custom') {
        if (typeof n.attrs?.panelColor === 'string') attrs.color = n.attrs.panelColor;
        if (typeof n.attrs?.panelIconText === 'string') attrs.icon = n.attrs.panelIconText;
      }
      return [{ type: 'callout', attrs, content: nonEmpty(kids()) }];
    }
    case 'codeBlock': {
      const t = (n.content ?? []).map((c: any) => c.text ?? '').join('');
      return [{ type: 'codeBlock', attrs: { language: n.attrs?.language || null }, ...(t ? { content: [text(t)] } : {}) }];
    }
    case 'rule':
      return [{ type: 'horizontalRule' }];
    case 'bulletList':
      return [{ type: 'bulletList', content: listItems(n.content ?? [], hooks) }];
    case 'orderedList': {
      const start = Number(n.attrs?.order) || 1;
      return [{ type: 'orderedList', attrs: { start }, content: listItems(n.content ?? [], hooks) }];
    }
    case 'taskList':
      return [taskList(n, hooks)];
    case 'decisionList':
      return [{
        type: 'decisionList',
        content: (n.content ?? []).filter((d: any) => d?.type === 'decisionItem').map((d: any) => ({
          type: 'decisionItem', attrs: { decided: d.attrs?.state !== 'UNDECIDED' }, content: [para(inlines(d.content ?? [], hooks))],
        })),
      }].filter((d) => d.content.length);
    case 'expand':
    case 'nestedExpand':
      return [{
        type: 'details',
        attrs: { open: false },
        content: [
          { type: 'detailsSummary', content: n.attrs?.title ? [text(String(n.attrs.title))] : [] },
          { type: 'detailsContent', content: nonEmpty(kids()) },
        ],
      }];
    case 'layoutSection': {
      const cols = (n.content ?? []).filter((c: any) => c?.type === 'layoutColumn').map((c: any) => ({
        type: 'column', attrs: { width: Number(c.attrs?.width) || null }, content: nonEmpty(blocks(c.content ?? [], hooks)),
      }));
      if (cols.length < 2) return cols.flatMap((c: PmNode) => c.content ?? []);
      return [{ type: 'columns', content: cols }];
    }
    case 'table':
      return [table(n, hooks)];
    case 'mediaSingle':
    case 'mediaGroup':
      return (n.content ?? []).flatMap((m: any) => media(m, hooks, false, n.type === 'mediaSingle' ? n.attrs : undefined));
    case 'media':
      return media(n, hooks, false);
    case 'blockCard':
    case 'embedCard':
      return [para(card(n, hooks))];
    case 'extension':
    case 'bodiedExtension': {
      const m = macro(n);
      if (m === 'jira') return [para([text(String(n.attrs.parameters.macroParams.key.value))])];
      if (n.type === 'bodiedExtension' && Array.isArray(n.content) && n.content.length) {
        return m === 'skip' ? kids() : [{ type: 'macro', attrs: macroAttrs(n) }, ...kids()];
      }
      return m === 'skip' ? [] : [{ type: 'macro', attrs: macroAttrs(n) }];
    }
    case 'placeholder':
      return [];
    default:
      // Inline content in a block position, or something new: keep what's inside.
      if (Array.isArray(n.content)) return kids();
      return inline(n, hooks);
  }
}

function alignment(n: any): string | null {
  const a = (n.marks ?? []).find((m: any) => m?.type === 'alignment')?.attrs?.align;
  return a === 'center' ? 'center' : a === 'end' ? 'right' : null;
}

function listItems(items: any[], hooks: AdfDocHooks): PmNode[] {
  return items.filter((i) => i?.type === 'listItem').map((i) => {
    const content = blocks(i.content ?? [], hooks);
    if (!content.length || !['paragraph', 'heading'].includes(content[0].type)) content.unshift(para());
    return { type: 'listItem', content };
  });
}

/** ADF nests a task list as a sibling of the items; Trace nests it inside the item before it. */
function taskList(n: any, hooks: AdfDocHooks): PmNode {
  const items: PmNode[] = [];
  for (const c of n.content ?? []) {
    if (c?.type === 'taskItem') {
      items.push({ type: 'taskItem', attrs: { checked: c.attrs?.state === 'DONE' }, content: [para(inlines(c.content ?? [], hooks))] });
    } else if (c?.type === 'taskList') {
      const nested = taskList(c, hooks);
      if (items.length) items[items.length - 1].content!.push(nested);
      else items.push({ type: 'taskItem', attrs: { checked: false }, content: [para(), nested] });
    }
  }
  return { type: 'taskList', content: items.length ? items : [{ type: 'taskItem', attrs: { checked: false }, content: [para()] }] };
}

function table(n: any, hooks: AdfDocHooks): PmNode {
  const rows = (n.content ?? []).filter((r: any) => r?.type === 'tableRow').map((r: any) => ({
    type: 'tableRow',
    content: (r.content ?? []).filter((c: any) => c?.type === 'tableCell' || c?.type === 'tableHeader').map((c: any) => {
      const attrs: Record<string, unknown> = {};
      if (Number(c.attrs?.colspan) > 1) attrs.colspan = Number(c.attrs.colspan);
      if (Number(c.attrs?.rowspan) > 1) attrs.rowspan = Number(c.attrs.rowspan);
      if (Array.isArray(c.attrs?.colwidth) && c.attrs.colwidth.every((w: unknown) => typeof w === 'number')) attrs.colwidth = c.attrs.colwidth;
      if (typeof c.attrs?.background === 'string' && /^#[0-9a-f]{3,8}$/i.test(c.attrs.background)) attrs.background = c.attrs.background;
      const content = blocks(c.content ?? [], hooks);
      return { type: c.type, ...(Object.keys(attrs).length ? { attrs } : {}), content: content.length ? content : [para()] };
    }),
  })).filter((r: PmNode) => r.content!.length);
  return { type: 'table', content: rows.length ? rows : [{ type: 'tableRow', content: [{ type: 'tableCell', content: [para()] }] }] };
}

function media(n: any, hooks: AdfDocHooks, inlined: boolean, single?: Record<string, any>): PmNode[] {
  const a = n.attrs ?? {};
  const width = single && Number(single.width) > 0 && single.widthType !== 'pixel' ? Math.min(Number(single.width), 100) : null;
  if (a.type === 'external' && SAFE_URL.test(a.url ?? '')) {
    const img: PmNode = { type: 'image', attrs: { src: a.url, alt: a.alt ?? '', ...(width ? { width } : {}) } };
    return inlined ? [img] : [para([img])];
  }
  const f = hooks.media?.(a) ?? null;
  if (!f) return [];
  if ('missing' in f) return [para([text(`(file not copied: ${f.missing})`, [{ type: 'italic' }])])];
  if (f.image) {
    // Pictures are inline in the editor, as in Markdown; one on its own gets its own paragraph.
    const img: PmNode = { type: 'image', attrs: { src: `attachment:${f.id}`, alt: String(a.alt ?? '') || f.name, ...(width ? { width } : {}) } };
    return inlined ? [img] : [para([img])];
  }
  const link = text(`📎 ${f.name}`, [{ type: 'link', attrs: { href: `attachment:${f.id}` } }]);
  return inlined ? [link] : [para([link])];
}

function card(n: any, hooks: AdfDocHooks): PmNode[] {
  const url = String(n.attrs?.url ?? '');
  if (!url) return [];
  const ref = hooks.link?.(url);
  if (ref) return [text(ref)];
  return SAFE_URL.test(url) ? [text(url, [{ type: 'link', attrs: { href: url } }])] : [];
}

/** 'jira' for an issue macro, 'skip' for macros Trace draws itself or that mean nothing outside Confluence, else 'keep'. */
function macro(n: any): 'jira' | 'skip' | 'keep' {
  const key = String(n.attrs?.extensionKey ?? '');
  if (key === 'jira' && n.attrs?.parameters?.macroParams?.key?.value) return 'jira';
  if (/^(anchor|contributors|recently-updated)$/.test(key)) return 'skip';
  return 'keep';
}

function macroAttrs(n: any): Record<string, unknown> {
  const params = n.attrs?.parameters?.macroParams ?? {};
  const shown: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    const value = (v as any)?.value;
    if (typeof value === 'string' && value && Object.keys(shown).length < 6) shown[k] = value.slice(0, 200);
  }
  return { name: String(n.attrs?.extensionKey ?? 'macro').slice(0, 80), params: shown };
}

function inlines(nodes: any[], hooks: AdfDocHooks): PmNode[] {
  // Neighbouring text with the same marks is one text node, as ProseMirror keeps it.
  const out: PmNode[] = [];
  for (const x of nodes.flatMap((n) => inline(n, hooks))) {
    const last = out[out.length - 1];
    if (x.type === 'text' && last?.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(x.marks ?? [])) last.text += x.text ?? '';
    else out.push(x);
  }
  return out;
}

function inline(n: any, hooks: AdfDocHooks): PmNode[] {
  if (!n || typeof n !== 'object') return [];
  switch (n.type) {
    case 'text': {
      const t = String(n.text ?? '');
      if (!t) return [];
      const marks: NonNullable<PmNode['marks']> = [];
      let refText: string | null = null;
      for (const m of n.marks ?? []) {
        if (m.type === 'strong') marks.push({ type: 'bold' });
        else if (m.type === 'em') marks.push({ type: 'italic' });
        else if (m.type === 'strike') marks.push({ type: 'strike' });
        else if (m.type === 'code') marks.push({ type: 'code' });
        else if (m.type === 'underline') marks.push({ type: 'underline' });
        else if (m.type === 'subsup') marks.push({ type: m.attrs?.type === 'sup' ? 'superscript' : 'subscript' });
        else if (m.type === 'textColor' && /^#[0-9a-f]{3,8}$/i.test(m.attrs?.color ?? '')) marks.push({ type: 'textStyle', attrs: { color: m.attrs.color } });
        else if (m.type === 'backgroundColor' && /^#[0-9a-f]{3,8}$/i.test(m.attrs?.color ?? '')) marks.push({ type: 'highlight', attrs: { color: m.attrs.color } });
        else if (m.type === 'link') {
          const href = String(m.attrs?.href ?? '');
          const ref = href ? hooks.link?.(href) : null;
          if (ref) refText = ref;
          else if (SAFE_URL.test(href)) marks.push({ type: 'link', attrs: { href } });
        }
      }
      // A link to a page that was copied becomes that page's ref, which Trace shows as a live chip.
      if (refText) return [text(refText)];
      // Code can't carry other marks in the editor.
      const code = marks.some((m) => m.type === 'code');
      return [text(t, code ? marks.filter((m) => m.type === 'code' || m.type === 'link') : marks)];
    }
    case 'hardBreak':
      return [{ type: 'hardBreak' }];
    case 'mention': {
      const label = String(n.attrs?.text ?? '').replace(/^@?/, '@');
      return label.length > 1 ? [{ type: 'mention', attrs: { id: String(n.attrs?.id ?? ''), label } }] : [];
    }
    case 'emoji': {
      const t = String(n.attrs?.text ?? n.attrs?.shortName ?? '');
      return t ? [text(t)] : [];
    }
    case 'date': {
      const ms = Number(n.attrs?.timestamp);
      return Number.isFinite(ms) && ms > 0 ? [{ type: 'date', attrs: { date: new Date(ms).toISOString().slice(0, 10) } }] : [];
    }
    case 'status': {
      const t = String(n.attrs?.text ?? '').trim();
      const color = STATUS_COLORS.has(n.attrs?.color) ? n.attrs.color : 'neutral';
      return t ? [{ type: 'status', attrs: { text: t.slice(0, 60), color } }] : [];
    }
    case 'inlineCard':
      return card(n, hooks);
    case 'mediaInline':
      return media(n, hooks, true);
    case 'inlineExtension': {
      if (macro(n) === 'jira') return [text(String(n.attrs.parameters.macroParams.key.value))];
      return macro(n) === 'skip' ? [] : [{ type: 'macroInline', attrs: macroAttrs(n) }];
    }
    case 'placeholder':
      return [];
    default:
      return Array.isArray(n.content) ? inlines(n.content, hooks) : [];
  }
}

// ---- keeping the page in step with server-side edits ----

const flat = (n: PmNode): string => (n.type === 'text' ? n.text ?? '' : (n.content ?? []).map(flat).join(''));

/**
 * Puts each new item's ref at the front of its task, as linkTasks does in the Markdown. Tasks are
 * matched by order: the nth unchecked task with no ref here is the nth line openTasks found.
 * Returns null when the two disagree, so the caller falls back to the Markdown alone.
 */
export function linkTasksInDoc(doc: PmNode, picks: { index: number; ref: string }[], open: number): PmNode | null {
  const copy: PmNode = structuredClone(doc);
  const tasks: PmNode[] = [];
  const walk = (n: PmNode) => {
    if (n.type === 'codeBlock') return;
    if (n.type === 'taskItem' && !n.attrs?.checked) {
      const first = n.content?.[0];
      const t = first ? flat(first).trim() : '';
      if (first && t && !new RegExp(REF.source).test(t)) tasks.push(first);
    }
    (n.content ?? []).forEach(walk);
  };
  walk(copy);
  if (tasks.length !== open) return null;
  for (const { index, ref } of picks) {
    const p = tasks[index];
    if (!p) return null;
    p.content = [text(`${ref} `), ...(p.content ?? [])];
  }
  return copy;
}

/** True when a page's stored content looks like a document the editor can open. */
export function isPageDoc(v: unknown): v is PmNode {
  return !!v && typeof v === 'object' && (v as any).type === 'doc' && Array.isArray((v as any).content);
}

/** Whether two JSON values are the same, whatever order their keys are in (Postgres jsonb sorts them). */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b || (a == null && b == null);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => sameJson(x, (b as unknown[])[i]));
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

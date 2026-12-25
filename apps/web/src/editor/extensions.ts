import { type AnyExtension, mergeAttributes, Node, type NodeViewRenderer, renderNestedMarkdownContent } from '@tiptap/core';
import CodeBlock from '@tiptap/extension-code-block';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import { ListItem, TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableRow } from '@tiptap/extension-table';
import HardBreak from '@tiptap/extension-hard-break';
import StarterKit from '@tiptap/starter-kit';
import { PageTableCell, PageTableHeader, richExtensions } from './rich';

/**
 * The page schema for the Docs editor, and how each piece reads and writes Trace's Markdown.
 * Pages are still stored as Markdown, so this list must round-trip everything the reader in
 * ../Markdown.tsx draws: GitHub's flavour, `> [!INFO]` panels, `[[Page]]` links, `==marks==`,
 * `attachment:` files and the live ```tql / ```release blocks. It has no React in it, so the
 * same list can convert Markdown on its own (see markdown.ts).
 */

export const CALLOUT_KINDS = ['info', 'note', 'tip', 'success', 'warning', 'caution', 'danger', 'important'] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

const CALLOUT = new RegExp(`^ {0,3}> ?\\[!(${CALLOUT_KINDS.join('|')})\\][ \\t]*(?:\\n|$)((?: {0,3}>.*(?:\\n|$))*)`, 'i');

/** A coloured panel, written `> [!INFO]` and then the panel's lines, each starting with `>`. */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return {
      kind: {
        default: 'info',
        parseHTML: (el) => el.getAttribute('data-kind') ?? 'info',
        renderHTML: (a) => ({ 'data-kind': a.kind }),
      },
      /** A custom panel's colour and icon, from Confluence. */
      color: { default: null, parseHTML: (el) => el.getAttribute('data-color'), renderHTML: (a) => (a.color ? { 'data-color': a.color, style: `background-color: ${a.color}` } : {}) },
      icon: { default: null, parseHTML: (el) => el.getAttribute('data-icon'), renderHTML: (a) => (a.icon ? { 'data-icon': a.icon } : {}) },
    };
  },
  parseHTML() {
    return [{ tag: 'aside[data-callout]' }];
  },
  renderHTML({ HTMLAttributes, node }) {
    return ['aside', mergeAttributes(HTMLAttributes, { 'data-callout': '', class: `md-callout ${node.attrs.kind}`, role: 'note' }), 0];
  },
  markdownTokenizer: {
    name: 'callout',
    level: 'block',
    start: (src: string) => src.search(/^ {0,3}> ?\[!/m),
    tokenize(src, _tokens, lexer) {
      const m = CALLOUT.exec(src);
      if (!m) return undefined;
      const inner = m[2].split('\n').map((l) => l.replace(/^ {0,3}> ?/, '')).join('\n');
      return { type: 'callout', raw: m[0], kind: m[1].toLowerCase(), tokens: lexer.blockTokens(inner) };
    },
  },
  parseMarkdown(token, h) {
    const children = (h.parseBlockChildren ?? h.parseChildren)(token.tokens ?? []);
    return h.createNode('callout', { kind: token.kind }, children.length ? children : [h.createNode('paragraph')]);
  },
  renderMarkdown(node, h) {
    const body = (node.content ?? []).map((c, i) => h.renderChild?.(c, i) ?? h.renderChildren([c])).join('\n\n');
    const lines = body.split('\n').map((l) => (l.trim() ? `> ${l}` : '>'));
    return [`> [!${String(node.attrs?.kind ?? 'info').toUpperCase()}]`, ...lines].join('\n');
  },
});

/** A link to another page by its title, written `[[Title]]` or `[[Title|shown text]]`. */
export const PageLink = Node.create({
  name: 'pageLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { title: { default: '' }, label: { default: null } };
  },
  parseHTML() {
    return [{ tag: 'span[data-page-link]', getAttrs: (el) => ({ title: el.getAttribute('data-title') ?? el.textContent ?? '', label: el.getAttribute('data-label') }) }];
  },
  renderHTML({ node }) {
    return ['span', { 'data-page-link': '', 'data-title': node.attrs.title, 'data-label': node.attrs.label, class: 'doc-page-link' }, node.attrs.label || node.attrs.title];
  },
  renderText: ({ node }) => `[[${node.attrs.title}]]`,
  markdownTokenizer: {
    name: 'pageLink',
    level: 'inline',
    start: (src: string) => src.indexOf('[['),
    tokenize(src) {
      const m = /^\[\[([^\]\n|]{1,200})(?:\|([^\]\n]*))?\]\]/.exec(src);
      if (!m) return undefined;
      return { type: 'pageLink', raw: m[0], title: m[1].trim(), label: m[2]?.trim() || null };
    },
  },
  parseMarkdown(token, h) {
    return h.createNode('pageLink', { title: token.title, label: token.label });
  },
  renderMarkdown(node) {
    const { title, label } = node.attrs ?? {};
    return label && label !== title ? `[[${title}|${label}]]` : `[[${title}]]`;
  },
});

/** Pictures can be sized (a percentage of the page width), as Confluence's are. */
const PageImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: { default: null, parseHTML: (el) => Number(el.getAttribute('data-width')) || null, renderHTML: (a) => (a.width ? { 'data-width': a.width, style: `width: ${a.width}%` } : {}) },
    };
  },
});

/** Tables written the compact way Trace pages already use: `| a | b |`, then `| --- | --- |`. */
const PageTable = Table.extend({
  renderMarkdown(node, h) {
    const rows = (node.content ?? []).map((row) =>
      (row.content ?? []).map((cell) =>
        h.renderChildren(cell.content ?? [], ' ').replace(/\n+/g, ' ').replace(/(?<!\\)\|/g, '\\|').trim(),
      ),
    );
    if (!rows.length) return '';
    const width = Math.max(...rows.map((r) => r.length));
    const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
    return [line(rows[0]), line(Array(width).fill('---')), ...rows.slice(1).map(line)].join('\n');
  },
});

/** A line break inside a paragraph is a plain new line in Trace's Markdown. */
const LineBreak = HardBreak.extend({ renderMarkdown: () => '\n' });

/** List items keep a line break's next line indented under the item, so it stays in the item. */
const PageListItem = ListItem.extend({
  renderMarkdown(node, h, ctx) {
    const ordered = ctx?.parentType === 'orderedList';
    const prefix = ordered ? `${(ctx?.meta?.parentAttrs?.start ?? 1) + (ctx?.index ?? 0)}. ` : '- ';
    return renderNestedMarkdownContent(node, h, prefix, ctx, { indentMainContent: true, alignNestedToPrefix: ordered });
  },
});

/** How the editor draws some blocks; left out when converting Markdown with no editor. */
export type PageViews = Partial<Record<'codeBlock' | 'image' | 'callout' | 'pageLink' | 'status' | 'date', NodeViewRenderer>>;

const withView = <T extends Node>(node: T, view?: NodeViewRenderer): T => (view ? (node.extend({ addNodeView: () => view }) as T) : node);

/** Every block, mark and keyboard rule the Docs editor knows. */
export function pageExtensions(views: PageViews = {}, { history = true }: { history?: boolean } = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      // Live editing brings its own undo, which only undoes this person's changes.
      ...(history ? {} : { undoRedo: false as const }),
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      underline: false,
      link: {
        openOnClick: false,
        autolink: true,
        protocols: ['attachment'],
        isAllowedUri: (url, ctx) => /^attachment:[0-9a-f-]{36}$/i.test(url) || ctx.defaultValidate(url),
      },
      // The drag handle draws its own drop line.
      dropcursor: { color: 'var(--accent, #2563eb)', width: 2 },
      hardBreak: false,
      listItem: false,
      codeBlock: false,
    }),
    withView(CodeBlock, views.codeBlock).configure({ enableTabIndentation: true }),
    LineBreak,
    PageListItem,
    Highlight.configure({ multicolor: true }),
    withView(PageImage, views.image).configure({ inline: true, allowBase64: false }),
    TaskList,
    TaskItem.configure({ nested: true }),
    PageTable.configure({ resizable: false }),
    TableRow,
    PageTableHeader,
    PageTableCell,
    withView(Callout, views.callout),
    withView(PageLink, views.pageLink),
    ...richExtensions(views),
  ];
}

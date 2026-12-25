import { tr } from '../i18n';
import { type AnyExtension, mergeAttributes, Node, type NodeViewRenderer } from '@tiptap/core';
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { TableCell, TableHeader } from '@tiptap/extension-table';
import TextAlign from '@tiptap/extension-text-align';
import Underline from '@tiptap/extension-underline';
import { Color, TextStyle } from '@tiptap/extension-text-style';
import { formatDate, macroLabel } from './format';

/**
 * Blocks and marks that Markdown can't hold, for pages that come from Confluence (and for anyone
 * who wants them): expands, column layouts, status lozenges, dates, mentions, decisions, macros,
 * text colours, underline, sub- and superscript, alignment and coloured table cells. Each one
 * still writes a sensible Markdown copy, which Trace keeps for search, mentions and history.
 */

/** Marks that only change how text looks write their text alone to Markdown. */
const markPlain = { renderMarkdown: (node: any, h: any) => h.renderChildren(node) };

export const PageTextStyle = TextStyle.extend(markPlain);
export const PageUnderline = Underline.extend(markPlain);
export const PageSubscript = Subscript.extend(markPlain);
export const PageSuperscript = Superscript.extend(markPlain);

/** A collapsible section: Confluence's expand. Markdown gets its title in bold, then what's inside. */
export const PageDetails = Details.extend({
  renderMarkdown(node, h) {
    const [summary, body] = node.content ?? [];
    const title = summary ? h.renderChildren(summary.content ?? []).trim() : '';
    const inner = body ? (body.content ?? []).map((c) => h.renderChildren([c])).join('\n\n') : '';
    return `${title ? `**${title}**\n\n` : ''}${inner}`;
  },
});

/** Side-by-side columns, as Confluence's page layouts. Markdown gets the columns one after another. */
export const Columns = Node.create({
  name: 'columns',
  group: 'block',
  content: 'column{2,4}',
  defining: true,
  isolating: true,
  parseHTML: () => [{ tag: 'div[data-columns]' }],
  renderHTML({ node, HTMLAttributes }) {
    const widths = (node.content as any).content.map((c: any) => c.attrs.width || 1);
    const total = widths.reduce((a: number, b: number) => a + b, 0);
    return ['div', mergeAttributes(HTMLAttributes, { 'data-columns': '', class: 'dx-columns', style: `grid-template-columns: ${widths.map((w: number) => `${(w / total) * 100}fr`).join(' ')}` }), 0];
  },
  renderMarkdown: (node, h) => (node.content ?? []).map((c) => h.renderChildren([c])).join('\n\n'),
});

export const Column = Node.create({
  name: 'column',
  content: 'block+',
  isolating: true,
  addAttributes: () => ({ width: { default: null, parseHTML: (el) => Number(el.getAttribute('data-width')) || null, renderHTML: (a) => (a.width ? { 'data-width': a.width } : {}) } }),
  parseHTML: () => [{ tag: 'div[data-column]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-column': '', class: 'dx-column' }), 0],
  renderMarkdown: (node, h) => (node.content ?? []).map((c) => h.renderChildren([c])).join('\n\n'),
});

export const STATUS_COLORS = ['neutral', 'blue', 'green', 'yellow', 'red', 'purple'] as const;

/** A coloured status lozenge, such as IN PROGRESS. */
export const Status = Node.create({
  name: 'status',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ text: { default: tr('To do') }, color: { default: 'neutral' } }),
  parseHTML: () => [{ tag: 'span[data-status]', getAttrs: (el) => ({ text: el.textContent ?? '', color: el.getAttribute('data-color') ?? 'neutral' }) }],
  renderHTML: ({ node }) => ['span', { 'data-status': '', 'data-color': node.attrs.color, class: `dx-status ${node.attrs.color}` }, String(node.attrs.text).toUpperCase()],
  renderText: ({ node }) => String(node.attrs.text).toUpperCase(),
  renderMarkdown: (node) => `**[${String(node.attrs?.text ?? '').toUpperCase()}]**`,
});

/** A date, shown the reader's way and written as YYYY-MM-DD. */
export const DateNode = Node.create({
  name: 'date',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ date: { default: new Date().toISOString().slice(0, 10) } }),
  parseHTML: () => [{ tag: 'time[data-date]', getAttrs: (el) => ({ date: el.getAttribute('datetime') }) }],
  renderHTML: ({ node }) => ['time', { 'data-date': '', datetime: node.attrs.date, class: 'dx-date' }, formatDate(node.attrs.date)],
  renderText: ({ node }) => node.attrs.date,
  renderMarkdown: (node) => String(node.attrs?.date ?? ''),
});


const PERSON_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** A person: someone in Trace, written `@[Name](user:ID)`, or a name from Confluence, which has no Trace account. */
export const PersonMention = Node.create({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ id: { default: '' }, label: { default: '' } }),
  parseHTML: () => [{ tag: 'span[data-mention]', getAttrs: (el) => ({ id: el.getAttribute('data-id') ?? '', label: el.textContent ?? '' }) }],
  renderHTML: ({ node }) => ['span', { 'data-mention': '', 'data-id': node.attrs.id, class: 'dx-mention' }, node.attrs.label],
  renderText: ({ node }) => node.attrs.label,
  markdownTokenizer: {
    name: 'mention',
    level: 'inline',
    start: (src: string) => src.indexOf('@['),
    tokenize(src) {
      const m = /^@\[([^\]\n]{1,200})\]\(user:([0-9a-f-]{36})\)/i.exec(src);
      return m ? { type: 'mention', raw: m[0], label: `@${m[1]}`, id: m[2] } : undefined;
    },
  },
  parseMarkdown: (token, h) => h.createNode('mention', { id: token.id, label: token.label }),
  renderMarkdown: (node) => {
    const label = String(node.attrs?.label ?? '');
    return PERSON_ID.test(String(node.attrs?.id ?? '')) ? `@[${label.replace(/^@/, '').replace(/[[\]\n]/g, ' ')}](user:${node.attrs!.id})` : label;
  },
});

/** Decisions, as Confluence's decision list: each one marked decided or not yet. */
export const DecisionList = Node.create({
  name: 'decisionList',
  group: 'block list',
  content: 'decisionItem+',
  parseHTML: () => [{ tag: 'ul[data-decisions]' }],
  renderHTML: ({ HTMLAttributes }) => ['ul', mergeAttributes(HTMLAttributes, { 'data-decisions': '', class: 'dx-decisions' }), 0],
  renderMarkdown: (node, h) => (node.content ?? []).map((c) => h.renderChildren([c])).join('\n'),
});

export const DecisionItem = Node.create({
  name: 'decisionItem',
  content: 'paragraph',
  defining: true,
  addAttributes: () => ({ decided: { default: true, parseHTML: (el) => el.getAttribute('data-decided') !== 'false', renderHTML: (a) => ({ 'data-decided': String(a.decided) }) } }),
  parseHTML: () => [{ tag: 'li[data-decision]' }],
  renderHTML: ({ HTMLAttributes }) => ['li', mergeAttributes(HTMLAttributes, { 'data-decision': '' }), 0],
  renderMarkdown: (node, h) => `- ${node.attrs?.decided === false ? '◇' : '✅'} ${h.renderChildren(node.content ?? []).trim()}`,
});

const macroAttrs = () => ({ name: { default: 'macro' }, params: { default: {} } });

/** A Confluence macro Trace can't run, kept with its settings so nothing is silently lost. */
export const Macro = Node.create({
  name: 'macro',
  group: 'block',
  atom: true,
  addAttributes: macroAttrs,
  parseHTML: () => [{ tag: 'div[data-macro]' }],
  renderHTML: ({ node }) => ['div', { 'data-macro': node.attrs.name, class: 'dx-macro' }, macroLabel(node.attrs)],
  renderMarkdown: (node) => (node.attrs?.name === 'toc' ? '' : `*(${macroLabel(node.attrs ?? {})})*`),
});

export const MacroInline = Node.create({
  name: 'macroInline',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: macroAttrs,
  parseHTML: () => [{ tag: 'span[data-macro]' }],
  renderHTML: ({ node }) => ['span', { 'data-macro': node.attrs.name, class: 'dx-macro inline' }, node.attrs.name],
  renderMarkdown: (node) => `*(${macroLabel(node.attrs ?? {})})*`,
});

/** Table cells can carry a background colour and spans, as Confluence's do. */
const background = {
  background: {
    default: null,
    parseHTML: (el: HTMLElement) => el.getAttribute('data-background'),
    renderHTML: (a: Record<string, any>) => (a.background ? { 'data-background': a.background, style: `background-color: ${a.background}` } : {}),
  },
};
export const PageTableCell = TableCell.extend({ addAttributes() { return { ...this.parent?.(), ...background }; } });
export const PageTableHeader = TableHeader.extend({ addAttributes() { return { ...this.parent?.(), ...background }; } });

export function richExtensions(views: { status?: NodeViewRenderer; date?: NodeViewRenderer } = {}): AnyExtension[] {
  return [
    PageTextStyle,
    Color,
    PageUnderline,
    PageSubscript,
    PageSuperscript,
    TextAlign.configure({ types: ['heading', 'paragraph'], alignments: ['left', 'center', 'right'] }),
    PageDetails.configure({ persist: true, HTMLAttributes: { class: 'dx-details' } }),
    DetailsSummary,
    DetailsContent,
    Columns,
    Column,
    views.status ? Status.extend({ addNodeView: () => views.status! }) : Status,
    views.date ? DateNode.extend({ addNodeView: () => views.date! }) : DateNode,
    PersonMention,
    DecisionList,
    DecisionItem,
    Macro,
    MacroInline,
  ];
}

import { tr } from '../i18n';
import { type ChainedCommands, type Editor, Extension, type JSONContent, type Range } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import { DragHandle } from '@tiptap/extension-drag-handle-react';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { EditorContent, NodeViewContent, type NodeViewProps, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import Suggestion from '@tiptap/suggestion';
import { createContext, type ReactNode, type Ref, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PageContent } from '../api';
import { Icon } from '../icons';
import type { MarkdownHooks } from '../Markdown';
import { Callout, CALLOUT_KINDS, type CalloutKind, pageExtensions } from './extensions';
import { formatDate } from './format';
import { FIELD, livePeople, type LiveSession } from './live';
import { docToMarkdown, markdownToDoc } from './markdown';
import { STATUS_COLORS } from './rich';
import './editor.css';

/**
 * The visual page editor for Docs: write as the page will look, with a block menu on `/`, page
 * links on `[[`, work items on `@`, drag handles, real tables and coloured panels. It reads and
 * writes the same Markdown the rest of Trace uses, so search, history, mentions and checklists
 * keep working unchanged.
 */

export interface PageOption {
  number: number;
  title: string;
  emoji?: string | null;
}

export interface ItemOption {
  ref: string;
  title: string;
  type: string;
}

export interface DocEditorHandle {
  /** The page as Markdown right now (pending changes included). */
  markdown: () => string;
  /** The page as the editor's document right now. */
  doc: () => PageContent;
  insertText: (text: string) => void;
  /** Puts an uploaded file where the cursor is: a picture shows, any other file is a link. */
  insertFile: (id: string, name: string, image: boolean) => void;
  focus: () => void;
}

/** Someone who can be mentioned. */
export interface PersonOption {
  id: string;
  name: string;
  email?: string;
}

interface Env {
  hooks: MarkdownHooks;
  projectKey: string;
}
const EnvContext = createContext<Env>({ hooks: {}, projectKey: '' });

const REF = /(?<![\w-])[A-Z][A-Z0-9]{1,9}-(?:(?:TC|DOC|RUN)-)?\d{1,9}(?![\w-])/g;
const ATTACHMENT = /^attachment:([0-9a-f-]{36})$/i;
const CALLOUT_LABEL: Record<CalloutKind, string> = {
  info: tr('Info'), note: tr('Note'), tip: tr('Tip'), success: tr('Success'), warning: tr('Warning'), caution: tr('Caution'), danger: tr('Danger'), important: tr('Important'),
};

// ---- node views: what a block looks like while you edit it ----

function useSettled<T>(value: T, ms = 600): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Code, plus Trace's live blocks: a ```tql search shows its items, a ```release block its readiness. */
function CodeView({ node, updateAttributes }: NodeViewProps) {
  const { hooks } = useContext(EnvContext);
  const lang: string = node.attrs.language ?? '';
  const text = node.textContent;
  const settled = useSettled(text.trim());
  if (lang === 'tql' || lang === 'release') {
    const tql = lang === 'tql';
    return (
      <NodeViewWrapper className={`dx-live dx-live-${lang}`}>
        <div className="dx-live-head" contentEditable={false}>
          <Icon name={tql ? 'filter' : 'readiness'} />
          <b>{tql ? 'Live work item list' : 'Release readiness'}</b>
          <span className="meta">{tql ? 'Edit the search below, the list stays current' : 'Type the release name below'}</span>
        </div>
        <pre className="dx-live-src" spellCheck={false}>
          <NodeViewContent<'code'> as="code" />
        </pre>
        <div className="dx-live-preview" contentEditable={false}>
          {settled ? hooks.renderBlock?.(lang, settled, 'live') : <p className="meta">{tql ? 'Type a search, such as status != done.' : 'Type a release name, such as 2.4.'}</p>}
        </div>
      </NodeViewWrapper>
    );
  }
  return (
    <NodeViewWrapper className="dx-code">
      <input
        className="dx-code-lang"
        contentEditable={false}
        value={lang}
        placeholder="Language"
        aria-label="Code language"
        spellCheck={false}
        onChange={(e) => updateAttributes({ language: e.target.value.replace(/[^\w-]/g, '').toLowerCase() || null })}
      />
      <pre className="md-code" spellCheck={false}>
        <NodeViewContent<'code'> as="code" />
      </pre>
    </NodeViewWrapper>
  );
}

/** A picture: files on the page are fetched with the sign-in, other pictures load as they are. */
function ImageView({ node, selected }: NodeViewProps) {
  const { hooks } = useContext(EnvContext);
  const src: string = node.attrs.src ?? '';
  const file = ATTACHMENT.exec(src);
  return (
    <NodeViewWrapper as="span" className={`dx-img ${selected ? 'is-selected' : ''}`} data-drag-handle="" style={node.attrs.width ? { width: `${node.attrs.width}%` } : undefined}>
      {file ? hooks.renderAttachment?.(file[1], node.attrs.alt ?? '', true, 'img') : <img src={/^https?:\/\//i.test(src) ? src : ''} alt={node.attrs.alt ?? ''} />}
    </NodeViewWrapper>
  );
}

function PageLinkView({ node, selected }: NodeViewProps) {
  const { hooks } = useContext(EnvContext);
  const { title, label } = node.attrs as { title: string; label: string | null };
  return (
    <NodeViewWrapper as="span" className={`dx-page-link ${selected ? 'is-selected' : ''}`}>
      {hooks.renderPageLink?.(title, label || title, 'pl') ?? <span className="doc-page-link">{label || title}</span>}
    </NodeViewWrapper>
  );
}

function CalloutView({ node, updateAttributes }: NodeViewProps) {
  const kind = node.attrs.kind as CalloutKind;
  return (
    <NodeViewWrapper
      as="aside"
      className={`md-callout dx-callout ${kind}${node.attrs.icon ? ' has-icon' : ''}`}
      role="note"
      data-icon={node.attrs.icon ?? undefined}
      style={node.attrs.color ? { background: node.attrs.color, borderColor: 'transparent' } : undefined}
    >
      <select
        className="dx-callout-kind"
        contentEditable={false}
        value={kind}
        aria-label="Panel type"
        onChange={(e) => updateAttributes({ kind: e.target.value })}
      >
        {CALLOUT_KINDS.map((k) => <option key={k} value={k}>{CALLOUT_LABEL[k]}</option>)}
      </select>
      <NodeViewContent className="dx-callout-body" />
    </NodeViewWrapper>
  );
}

/** A status lozenge; selected, it shows a box to change its words and colour. */
function StatusView({ node, selected, updateAttributes }: NodeViewProps) {
  const { text, color } = node.attrs as { text: string; color: string };
  return (
    <NodeViewWrapper as="span" className="dx-atom">
      <span className={`dx-status ${color}`}>{String(text).toUpperCase() || 'STATUS'}</span>
      {selected && (
        <span className="dx-pop" contentEditable={false}>
          <input autoFocus value={text} maxLength={60} aria-label="Status" onChange={(e) => updateAttributes({ text: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
          {STATUS_COLORS.map((c) => (
            <button key={c} type="button" title={c} aria-label={`${c} status`} className={`dx-status-dot ${c} ${c === color ? 'on' : ''}`} onMouseDown={(e) => (e.preventDefault(), updateAttributes({ color: c }))} />
          ))}
        </span>
      )}
    </NodeViewWrapper>
  );
}

/** A date; selected, it shows a date picker. */
function DateView({ node, selected, updateAttributes }: NodeViewProps) {
  return (
    <NodeViewWrapper as="span" className="dx-atom">
      <time className="dx-date" dateTime={node.attrs.date}>{formatDate(node.attrs.date)}</time>
      {selected && (
        <span className="dx-pop" contentEditable={false}>
          <input type="date" value={node.attrs.date} aria-label="Date" onChange={(e) => e.target.value && updateAttributes({ date: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
        </span>
      )}
    </NodeViewWrapper>
  );
}

/** Work item refs (WEB-12) are plain text in a page; this marks them so they read as links while editing. */
const RefMarks = Extension.create({
  name: 'refMarks',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('refMarks'),
        props: {
          decorations(state) {
            const out: Decoration[] = [];
            state.doc.descendants((node, pos, parent) => {
              if (!node.isText || parent?.type.name === 'codeBlock' || node.marks.some((m) => m.type.name === 'code' || m.type.name === 'link')) return;
              for (const m of node.text!.matchAll(REF)) out.push(Decoration.inline(pos + m.index!, pos + m.index! + m[0].length, { class: 'dx-ref' }));
            });
            return DecorationSet.create(state.doc, out);
          },
        },
      }),
    ];
  },
});

// ---- pop-up menus on "/", "[[" and "@" ----

interface MenuItem {
  id: string;
  label: string;
  hint?: string;
  icon?: string;
  lead?: ReactNode;
  run: (editor: Editor, range: Range) => void;
}

interface MenuState {
  items: MenuItem[];
  pick: number;
  rect: DOMRect | null;
  run: (item: MenuItem) => void;
  empty: string;
}

/** Shares one menu between the suggestion plugins (outside React) and the menu drawn in React. */
function createMenuBus() {
  let state: MenuState | null = null;
  let listener: (s: MenuState | null) => void = () => undefined;
  const set = (s: MenuState | null) => {
    state = s;
    listener(s);
  };
  return {
    subscribe: (fn: (s: MenuState | null) => void) => (listener = fn),
    set,
    get: () => state,
    key(event: KeyboardEvent): boolean {
      if (!state) return false;
      const n = state.items.length;
      if (event.key === 'ArrowDown' && n) return set({ ...state, pick: (state.pick + 1) % n }), true;
      if (event.key === 'ArrowUp' && n) return set({ ...state, pick: (state.pick - 1 + n) % n }), true;
      if ((event.key === 'Enter' || event.key === 'Tab') && n) return state.run(state.items[state.pick]), true;
      if (event.key === 'Escape') return set(null), true;
      return false;
    },
  };
}
type MenuBus = ReturnType<typeof createMenuBus>;

function suggestionMenu(name: string, char: string, bus: MenuBus, items: (query: string) => MenuItem[] | Promise<MenuItem[]>, empty: string, allowSpaces = false) {
  return Extension.create({
    name,
    addProseMirrorPlugins() {
      return [
        Suggestion<MenuItem, MenuItem>({
          editor: this.editor,
          pluginKey: new PluginKey(name),
          char,
          allowSpaces,
          decorationClass: 'dx-query',
          items: ({ query }) => items(query),
          command: ({ editor, range, props }) => props.run(editor, range),
          render: () => {
            const show = (p: { items: MenuItem[]; clientRect?: (() => DOMRect | null) | null; command: (i: MenuItem) => void }) =>
              bus.set({ items: p.items, pick: 0, rect: p.clientRect?.() ?? null, run: p.command, empty });
            return { onStart: show, onUpdate: show, onKeyDown: ({ event }) => bus.key(event), onExit: () => bus.set(null) };
          },
        }),
      ];
    },
  });
}

function PopupMenu({ bus, label }: { bus: MenuBus; label: string }) {
  const [state, setState] = useState<MenuState | null>(bus.get());
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => void bus.subscribe(setState), [bus]);
  useEffect(() => list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }), [state?.pick]);
  if (!state?.rect) return null;
  const below = state.rect.bottom + 330 < window.innerHeight;
  const style = { left: Math.min(state.rect.left, window.innerWidth - 330), ...(below ? { top: state.rect.bottom + 6 } : { top: 'auto', bottom: window.innerHeight - state.rect.top + 6 }) };
  return createPortal(
    <ul className="doc-slash dx-menu" role="listbox" aria-label={label} style={style} ref={list}>
      {state.items.length === 0 && <li className="meta dx-menu-empty">{state.empty}</li>}
      {state.items.map((s, i) => (
        <li key={s.id} role="option" aria-selected={i === state.pick}>
          <button onMouseDown={(e) => (e.preventDefault(), state.run(s))} className={i === state.pick ? 'on' : ''}>
            {s.lead ?? <Icon name={s.icon ?? 'doc'} />}
            <span><b>{s.label}</b>{s.hint && <span className="meta">{s.hint}</span>}</span>
          </button>
        </li>
      ))}
    </ul>,
    document.body,
  );
}

/** Who else is editing the page right now, as initials in their cursor colour. */
function LivePeople({ provider }: { provider: LiveSession['provider'] }) {
  const [people, setPeople] = useState(() => livePeople(provider));
  useEffect(() => {
    const update = () => setPeople(livePeople(provider));
    provider.awareness?.on('change', update);
    return () => provider.awareness?.off('change', update);
  }, [provider]);
  const others = people.filter((p) => !p.me);
  const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  return (
    <span className="dx-people" aria-label={others.length ? `Editing now: ${people.map((p) => (p.me ? 'you' : p.user.name)).join(', ')}` : 'Only you are editing'}>
      {people.slice(0, 5).map((p) => (
        <span key={p.id} className={`dx-person${p.me ? ' me' : ''}`} style={{ background: p.user.color }} title={p.me ? `${p.user.name} (you)` : `${p.user.name} is editing`}>
          {initials(p.user.name)}
        </span>
      ))}
      {people.length > 5 && <span className="dx-person more">+{people.length - 5}</span>}
      <span className="dx-live-dot" title="Changes are shared as you type">{others.length ? 'Live' : 'Live, only you'}</span>
    </span>
  );
}

const run = (editor: Editor, range: Range) => editor.chain().focus().deleteRange(range);

/** Blocks only a Docs page can keep: Markdown has no way to write them. */
const PAGE_ONLY = new Set(['expand', 'columns2', 'columns3', 'status', 'date', 'release']);

/** The blocks the "/" menu offers. */
function blockItems(projectKey: string): MenuItem[] {
  const panel = (kind: CalloutKind, hint: string, icon: string): MenuItem => ({
    id: kind, label: tr(`${CALLOUT_LABEL[kind]} panel`), hint, icon,
    run: (e, r) => run(e, r).wrapIn(Callout.name, { kind }).run(),
  });
  const live = (language: string, text: string) => (e: Editor, r: Range) =>
    run(e, r).insertContent({ type: 'codeBlock', attrs: { language }, content: text ? [{ type: 'text', text }] : [] }).run();
  return [
    { id: 'text', label: tr('Text'), hint: tr('Plain paragraph'), icon: 'edit', run: (e, r) => run(e, r).setParagraph().run() },
    { id: 'h1', label: tr('Heading 1'), hint: tr('Page section'), icon: 'list', run: (e, r) => run(e, r).setHeading({ level: 1 }).run() },
    { id: 'h2', label: tr('Heading 2'), hint: tr('Section'), icon: 'list', run: (e, r) => run(e, r).setHeading({ level: 2 }).run() },
    { id: 'h3', label: tr('Heading 3'), hint: tr('Subsection'), icon: 'list', run: (e, r) => run(e, r).setHeading({ level: 3 }).run() },
    { id: 'task', label: tr('Checklist'), hint: tr('Tasks that can become work items'), icon: 'check', run: (e, r) => run(e, r).toggleTaskList().run() },
    { id: 'bullet', label: tr('Bulleted list'), hint: tr('Simple list'), icon: 'list', run: (e, r) => run(e, r).toggleBulletList().run() },
    { id: 'numbered', label: tr('Numbered list'), hint: '1, 2, 3', icon: 'list', run: (e, r) => run(e, r).toggleOrderedList().run() },
    { id: 'table', label: tr('Table'), hint: tr('Rows and columns'), icon: 'grid', run: (e, r) => run(e, r).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    panel('info', tr('Highlighted note'), 'open'),
    panel('warning', tr('Something to watch out for'), 'warn'),
    panel('tip', tr('Good advice'), 'good'),
    panel('success', tr('Done or approved'), 'check'),
    panel('danger', tr('A blocker or risk'), 'critical'),
    panel('note', tr('A side note'), 'chat'),
    {
      id: 'expand', label: tr('Expand'), hint: tr('A section that opens on click'), icon: 'chevron',
      run: (e, r) => run(e, r).insertContent({ type: 'details', content: [{ type: 'detailsSummary', content: [{ type: 'text', text: 'Details' }] }, { type: 'detailsContent', content: [{ type: 'paragraph' }] }] }).run(),
    },
    { id: 'columns2', label: tr('Two columns'), hint: tr('Side by side'), icon: 'width', run: (e, r) => intoFirst(run(e, r).insertContent(columns(2)), 'columns').run() },
    { id: 'columns3', label: tr('Three columns'), hint: tr('Side by side'), icon: 'width', run: (e, r) => intoFirst(run(e, r).insertContent(columns(3)), 'columns').run() },
    { id: 'status', label: tr('Status'), hint: tr('A coloured label, such as IN PROGRESS'), icon: 'progress', run: (e, r) => run(e, r).insertContent([{ type: 'status', attrs: { text: tr('In progress'), color: 'blue' } }, { type: 'text', text: ' ' }]).run() },
    { id: 'date', label: tr('Date'), hint: tr('Pick a day'), icon: 'clock', run: (e, r) => run(e, r).insertContent([{ type: 'date', attrs: { date: new Date().toISOString().slice(0, 10) } }, { type: 'text', text: ' ' }]).run() },
    { id: 'quote', label: tr('Quote'), hint: tr('Quoted text'), icon: 'chat', run: (e, r) => run(e, r).toggleBlockquote().run() },
    { id: 'tql', label: tr('Live work item list'), hint: tr('A search that stays current'), icon: 'filter', run: live('tql', `project = ${projectKey} AND status != done`) },
    { id: 'release', label: tr('Release readiness'), hint: tr('Score and verdict, always current'), icon: 'readiness', run: live('release', '') },
    { id: 'code', label: tr('Code block'), hint: tr('Monospaced code'), icon: 'terminal', run: (e, r) => run(e, r).toggleCodeBlock().run() },
    { id: 'divider', label: tr('Divider'), hint: tr('A line across the page'), icon: 'width', run: (e, r) => run(e, r).setHorizontalRule().run() },
    { id: 'page', label: tr('Link to a page'), hint: tr('Type [[ to search pages'), icon: 'doc', run: (e, r) => run(e, r).insertContent('[[').run() },
    { id: 'item', label: tr('Mention a work item'), hint: tr('Type @ to search items'), icon: 'story', run: (e, r) => run(e, r).insertContent('@').run() },
  ];
}

/** After inserting a block, put the cursor in its first text line (insertContent leaves it in the last). */
const intoFirst = (chain: ChainedCommands, type: string) => chain.command(({ tr }) => {
  const $pos = tr.selection.$from;
  for (let d = $pos.depth; d > 0; d--) {
    if ($pos.node(d).type.name === type) { tr.setSelection(TextSelection.near(tr.doc.resolve($pos.start(d)))); return true; }
  }
  return true;
});

const columns = (n: number) => ({ type: 'columns', content: Array.from({ length: n }, () => ({ type: 'column', attrs: { width: Math.round(100 / n) }, content: [{ type: 'paragraph' }] })) });

const match = (q: string, ...texts: string[]) => texts.join(' ').toLowerCase().includes(q.trim().toLowerCase());

// ---- the editor ----

export function DocEditor({
  initial, initialDoc, projectKey, hooks, pages, findItems, onChange, onSave, handle, toolbarEnd, live: shared, people, onFiles, compact, placeholder, takeFocus = compact,
}: {
  initial: string;
  /** The page's document, when it has one; otherwise the editor reads `initial` (Markdown). */
  initialDoc?: JSONContent | null;
  projectKey: string;
  hooks: MarkdownHooks;
  pages: PageOption[];
  findItems: (text: string) => Promise<ItemOption[]>;
  onChange: (markdown: string, doc: PageContent) => void;
  onSave: () => void;
  handle?: Ref<DocEditorHandle>;
  /** Extra buttons at the end of the toolbar. */
  toolbarEnd?: ReactNode;
  /** Edit together: the page's shared live draft, which then replaces `initial` and `initialDoc`. */
  live?: LiveSession | null;
  /** People the "@" menu offers, before work items. */
  people?: PersonOption[];
  /** Files pasted or dropped into the text. */
  onFiles?: (files: File[]) => void;
  /** For a ticket's text, which is kept as Markdown only: a short toolbar and no blocks Markdown can't hold. */
  compact?: boolean;
  /** Whether typing starts here once it opens; a small editor's does unless told not to. */
  takeFocus?: boolean;
  /** What the empty editor says. */
  placeholder?: string;
}) {
  const live = useRef({ pages, findItems, onChange, onSave, people, onFiles, placeholder });
  live.current = { pages, findItems, onChange, onSave, people, onFiles, placeholder };
  const buses = useMemo(() => ({ block: createMenuBus(), page: createMenuBus(), item: createMenuBus() }), []);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const extensions = useMemo(() => {
    const blocks = blockItems(projectKey).filter((b) => !compact || !PAGE_ONLY.has(b.id));
    return [
      ...pageExtensions({
        codeBlock: ReactNodeViewRenderer(CodeView),
        image: ReactNodeViewRenderer(ImageView),
        callout: ReactNodeViewRenderer(CalloutView),
        pageLink: ReactNodeViewRenderer(PageLinkView),
        status: ReactNodeViewRenderer(StatusView),
        date: ReactNodeViewRenderer(DateView),
      }, { history: !shared }),
      ...(shared
        ? [
          Collaboration.configure({ document: shared.doc, field: FIELD }),
          CollaborationCaret.configure({ provider: shared.provider, user: shared.user }),
        ]
        : []),
      RefMarks,
      Extension.create({
        name: 'placeholderText',
        addProseMirrorPlugins() {
          return [
            new Plugin({
              key: new PluginKey('placeholderText'),
              props: {
                decorations: ({ doc, selection }) => {
                  const { $from } = selection;
                  const node = $from.parent;
                  if (node.type.name !== 'paragraph' || node.content.size || !selection.empty) return null;
                  const hint = tr(doc.childCount === 1 && !doc.firstChild!.content.size ? live.current.placeholder ?? 'Start writing, or type / for headings, tables, panels and live lists' : `Type / for blocks, [[ for a page, @ for ${live.current.people ? 'a person or ' : ''}a work item`);
                  return DecorationSet.create(doc, [Decoration.node($from.before(), $from.after(), { class: 'dx-empty', 'data-placeholder': hint })]);
                },
              },
            }),
          ];
        },
        addKeyboardShortcuts() {
          return { 'Mod-s': () => (live.current.onSave(), true) };
        },
      }),
      suggestionMenu('blockMenu', '/', buses.block, (q) => blocks.filter((b) => match(q, b.label, b.id, b.hint ?? '')), tr('No block by that name')),
      suggestionMenu('pageMenu', '[[', buses.page, (q) => {
        const found = live.current.pages.filter((p) => match(q, p.title)).slice(0, 8).map<MenuItem>((p) => ({
          id: `p${p.number}`, label: p.title, hint: `${projectKey}-DOC-${p.number}`, lead: <span className="dx-menu-emoji">{p.emoji || <Icon name="doc" />}</span>,
          run: (e, r) => e.chain().focus().insertContentAt(r, [{ type: 'pageLink', attrs: { title: p.title } }, { type: 'text', text: ' ' }]).run(),
        }));
        const title = q.trim().replace(/\]+$/, '');
        if (title && !found.some((f) => f.label.toLowerCase() === title.toLowerCase()))
          found.push({ id: 'new', label: `Link to “${title}”`, hint: 'No page with this title yet', icon: 'plus', run: (e, r) => e.chain().focus().insertContentAt(r, [{ type: 'pageLink', attrs: { title } }, { type: 'text', text: ' ' }]).run() });
        return found;
      }, tr('Type a page title'), true),
      suggestionMenu('itemMenu', '@', buses.item, async (q) => {
        const people = (live.current.people ?? []).filter((p) => match(q, p.name, p.email ?? '')).slice(0, 6).map<MenuItem>((p) => ({
          id: p.id, label: p.name, hint: p.email, icon: 'user',
          run: (e, r) => e.chain().focus().insertContentAt(r, [{ type: 'mention', attrs: { id: p.id, label: `@${p.name}` } }, { type: 'text', text: ' ' }]).run(),
        }));
        // With people on the menu, a bare "@" is about them; items come once something is typed.
        const found = live.current.people && !q ? [] : await live.current.findItems(q).catch(() => []);
        return people.concat(found.slice(0, 8 - people.length).map<MenuItem>((i) => ({
          id: i.ref, label: i.title, hint: i.ref, icon: i.type === 'bug' ? 'bug' : i.type === 'epic' ? 'epic' : i.type === 'task' ? 'task' : 'story',
          run: (e, r) => e.chain().focus().insertContentAt(r, `${i.ref} `).run(),
        })));
      }, tr(people ? 'Nobody and no work item matches' : 'No work item matches')),
    ];
  }, [projectKey, buses, shared, compact, !!people]);

  // Text copied from a spreadsheet or a page also carries a picture of itself: then the text wins.
  const takeFiles = (data: DataTransfer | null, event: Event) => {
    const files = [...(data?.files ?? [])];
    if (!files.length || !live.current.onFiles || data!.types.includes('text/html')) return false;
    event.preventDefault();
    live.current.onFiles(files);
    return true;
  };

  const editor = useEditor({
    extensions,
    // A live draft brings its own content, which may hold others' changes not saved yet.
    content: shared ? undefined : initialDoc ?? markdownToDoc(initial),
    // A ticket's editor opens because someone wants to type now.
    autofocus: takeFocus ? 'end' : false,
    editorProps: {
      attributes: { class: 'md dx-content', 'aria-label': tr(compact ? 'Text' : 'Page text'), spellcheck: 'true' },
      handlePaste: (_view, event) => takeFiles(event.clipboardData, event),
      handleDrop: (_view, event) => takeFiles(event.dataTransfer, event),
    },
    onCreate: ({ editor }) => {
      if (!shared) return;
      const doc = editor.getJSON() as PageContent;
      live.current.onChange(docToMarkdown(doc), doc);
    },
    onUpdate: ({ editor }) => {
      // Writing Markdown on every key is wasted work on a long page, so it waits for a pause.
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        const doc = editor.getJSON() as PageContent;
        live.current.onChange(docToMarkdown(doc), doc);
      }, 150);
    },
  });

  useImperativeHandle(handle, () => ({
    markdown: () => {
      if (timer.current) clearTimeout(timer.current);
      const doc = editor.getJSON() as PageContent;
      const md = docToMarkdown(doc);
      live.current.onChange(md, doc);
      return md;
    },
    doc: () => editor.getJSON() as PageContent,
    insertText: (text) => void editor.chain().focus().insertContent(text).run(),
    insertFile: (id, name, image) => {
      const label = name.replace(/[[\]]/g, ' ');
      editor.chain().focus().insertContent(image
        ? [{ type: 'image', attrs: { src: `attachment:${id}`, alt: label } }, { type: 'text', text: ' ' }]
        : [{ type: 'text', text: label, marks: [{ type: 'link', attrs: { href: `attachment:${id}` } }] }, { type: 'text', text: ' ' }]).run();
    },
    focus: () => void editor.commands.focus(),
  }), [editor]);

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  return (
    <EnvContext.Provider value={{ hooks, projectKey }}>
      <div className={`dx${compact ? ' compact' : ''}`}>
        <Toolbar editor={editor} projectKey={projectKey} compact={compact} end={<>{shared && <LivePeople provider={shared.provider} />}{toolbarEnd}</>} />
        <div className="dx-sheet">
          <DragHandle editor={editor} className="dx-handle">
            <Icon name="more" />
          </DragHandle>
          <EditorContent editor={editor} />
        </div>
        <SelectionMenu editor={editor} />
        <TableMenu editor={editor} />
        <PopupMenu bus={buses.block} label="Insert a block" />
        <PopupMenu bus={buses.page} label="Link to a page" />
        <PopupMenu bus={buses.item} label={people ? 'Mention a person or a work item' : 'Mention a work item'} />
      </div>
    </EnvContext.Provider>
  );
}

// ---- toolbars ----

function Toolbar({ editor, projectKey, compact, end }: { editor: Editor; projectKey: string; compact?: boolean; end?: ReactNode }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      style: e.isActive('heading', { level: 1 }) ? 'h1' : e.isActive('heading', { level: 2 }) ? 'h2' : e.isActive('heading', { level: 3 }) ? 'h3' : e.isActive('heading', { level: 4 }) ? 'h4' : e.isActive('codeBlock') ? 'code' : 'p',
      bold: e.isActive('bold'), italic: e.isActive('italic'), strike: e.isActive('strike'), code: e.isActive('code'), mark: e.isActive('highlight'),
      bullet: e.isActive('bulletList'), ordered: e.isActive('orderedList'), task: e.isActive('taskList'), callout: e.isActive('callout'), quote: e.isActive('blockquote'),
      undo: e.can().undo(), redo: e.can().redo(),
    }),
  });
  const c = () => editor.chain().focus();
  const setStyle = (v: string) => {
    if (v === 'p') c().setParagraph().run();
    else if (v === 'code') c().toggleCodeBlock().run();
    else c().setHeading({ level: Number(v.slice(1)) as 1 | 2 | 3 | 4 }).run();
  };
  const block = (language: string, text: string) => c().insertContent({ type: 'codeBlock', attrs: { language }, content: text ? [{ type: 'text', text }] : [] }).run();
  return (
    <div className="doc-toolbar dx-toolbar" role="toolbar" aria-label="Formatting">
      <button title="Undo (Ctrl Z)" aria-label="Undo" disabled={!s.undo} onClick={() => c().undo().run()}>↶</button>
      <button title="Redo (Ctrl Shift Z)" aria-label="Redo" disabled={!s.redo} onClick={() => c().redo().run()}>↷</button>
      <span className="sep" />
      <select className="dx-style" value={s.style} onChange={(e) => setStyle(e.target.value)} aria-label="Text style">
        <option value="p">Normal text</option>
        <option value="h1">Heading 1</option>
        <option value="h2">Heading 2</option>
        <option value="h3">Heading 3</option>
        <option value="h4">Heading 4</option>
        <option value="code">Code</option>
      </select>
      <span className="sep" />
      <button title="Bold (Ctrl B)" className={s.bold ? 'on' : ''} onClick={() => c().toggleBold().run()}><b>B</b></button>
      <button title="Italic (Ctrl I)" className={s.italic ? 'on' : ''} onClick={() => c().toggleItalic().run()}><i>I</i></button>
      <button title="Strikethrough" className={s.strike ? 'on' : ''} onClick={() => c().toggleStrike().run()}><s>S</s></button>
      <button title="Inline code (Ctrl E)" className={s.code ? 'on' : ''} onClick={() => c().toggleCode().run()}><code>{'<>'}</code></button>
      <button title="Highlight (Ctrl Shift H)" className={s.mark ? 'on' : ''} onClick={() => c().toggleHighlight().run()}><mark className="dx-mark">A</mark></button>
      <span className="sep" />
      <button title="Checklist" className={s.task ? 'on' : ''} onClick={() => c().toggleTaskList().run()}><Icon name="check" /></button>
      <button title="Bulleted list" className={s.bullet ? 'on' : ''} onClick={() => c().toggleBulletList().run()}><Icon name="list" /></button>
      <button title="Numbered list" className={s.ordered ? 'on' : ''} onClick={() => c().toggleOrderedList().run()}>1.</button>
      <button title="Table" onClick={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><Icon name="grid" /></button>
      <button title="Info panel" className={s.callout ? 'on' : ''} onClick={() => (s.callout ? c().lift(Callout.name).run() : c().wrapIn(Callout.name, { kind: 'info' }).run())}><Icon name="open" /></button>
      <button title="Divider" onClick={() => c().setHorizontalRule().run()}><Icon name="width" /></button>
      <span className="sep" />
      {compact ? (
        <button title="Mention a person or a work item (type @)" onClick={() => c().insertContent('@').run()}>@</button>
      ) : (
        <>
          <button title="Mention a work item (type @)" onClick={() => c().insertContent('@').run()}><Icon name="story" /> Work item</button>
          <button title="A live list of work items" onClick={() => block('tql', `project = ${projectKey} AND status != done`)}><Icon name="filter" /> Live list</button>
          <button title="Release readiness, always current" onClick={() => block('release', '')}><Icon name="readiness" /> Readiness</button>
        </>
      )}
      <span className="spacer" />
      {end}
    </div>
  );
}

/** Formatting for selected text, and the link box. */
function SelectionMenu({ editor }: { editor: Editor }) {
  const [linking, setLinking] = useState(false);
  const [href, setHref] = useState('');
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({ bold: e.isActive('bold'), italic: e.isActive('italic'), strike: e.isActive('strike'), code: e.isActive('code'), mark: e.isActive('highlight'), link: e.getAttributes('link').href as string | undefined }),
  });
  const c = () => editor.chain().focus();
  const applyLink = () => {
    const url = href.trim();
    if (!url) c().extendMarkRange('link').unsetLink().run();
    else c().extendMarkRange('link').setLink({ href: /^(https?:|mailto:|\/|#|attachment:)/i.test(url) ? url : `https://${url}` }).run();
    setLinking(false);
  };
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="selectionMenu"
      className="dx-bubble"
      shouldShow={({ editor: e, state }) => !state.selection.empty && e.isEditable && !e.isActive('codeBlock') && !e.isActive('image') && !e.isActive('pageLink') && state.selection.constructor.name !== 'CellSelection'}
      options={{ placement: 'top', onHide: () => setLinking(false) }}
    >
      {linking ? (
        <form className="dx-link-form" onSubmit={(e) => (e.preventDefault(), applyLink())}>
          <input autoFocus value={href} onChange={(e) => setHref(e.target.value)} placeholder="Paste a link" aria-label="Link address" onKeyDown={(e) => e.key === 'Escape' && setLinking(false)} />
          <button className="primary">Apply</button>
          {s.link && <button type="button" onClick={() => (c().extendMarkRange('link').unsetLink().run(), setLinking(false))}>Remove</button>}
        </form>
      ) : (
        <>
          <button title="Bold" className={s.bold ? 'on' : ''} onClick={() => c().toggleBold().run()}><b>B</b></button>
          <button title="Italic" className={s.italic ? 'on' : ''} onClick={() => c().toggleItalic().run()}><i>I</i></button>
          <button title="Strikethrough" className={s.strike ? 'on' : ''} onClick={() => c().toggleStrike().run()}><s>S</s></button>
          <button title="Inline code" className={s.code ? 'on' : ''} onClick={() => c().toggleCode().run()}><code>{'<>'}</code></button>
          <button title="Highlight" className={s.mark ? 'on' : ''} onClick={() => c().toggleHighlight().run()}><mark className="dx-mark">A</mark></button>
          <span className="sep" />
          <button title="Link" className={s.link ? 'on' : ''} onClick={() => (setHref(s.link ?? ''), setLinking(true))}>Link</button>
        </>
      )}
    </BubbleMenu>
  );
}

/** Rows, columns and headers, shown while the cursor is in a table. */
function TableMenu({ editor }: { editor: Editor }) {
  const c = () => editor.chain().focus();
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="tableMenu"
      className="dx-bubble dx-table-menu"
      shouldShow={({ editor: e }) => e.isEditable && e.isActive('table')}
      getReferencedVirtualElement={() => {
        const { view, state } = editor;
        let el: HTMLElement | null = view.domAtPos(state.selection.from).node as HTMLElement;
        while (el && el.nodeName !== 'TABLE') el = el.parentElement;
        return el ? { getBoundingClientRect: () => el!.getBoundingClientRect(), getClientRects: () => el!.getClientRects() } : null;
      }}
      options={{ placement: 'top-start' }}
    >
      <button title="Add a row above" onClick={() => c().addRowBefore().run()}>Row ↑</button>
      <button title="Add a row below" onClick={() => c().addRowAfter().run()}>Row ↓</button>
      <button title="Add a column on the left" onClick={() => c().addColumnBefore().run()}>Col ←</button>
      <button title="Add a column on the right" onClick={() => c().addColumnAfter().run()}>Col →</button>
      <span className="sep" />
      <button title="Delete this row" onClick={() => c().deleteRow().run()}>Delete row</button>
      <button title="Delete this column" onClick={() => c().deleteColumn().run()}>Delete column</button>
      <button title="Delete the table" onClick={() => c().deleteTable().run()}><Icon name="trash" /></button>
    </BubbleMenu>
  );
}

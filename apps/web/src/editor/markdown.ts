import type { JSONContent } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { pageExtensions } from './extensions';

let manager: MarkdownManager | null = null;
const md = () => (manager ??= new MarkdownManager({ extensions: pageExtensions(), indentation: { style: 'space', size: 2 } }));

/** Stands in for the text of an empty task (`- [ ]`), which Markdown would otherwise read as a plain `[ ]`. */
const EMPTY = '\u2060';
const EMPTY_TASK = /^(\s*(?:[-*+]|\d{1,9}[.)]) \[[ xX]\])\s*$/;
const FENCE = /^\s*(```+|~~~+)/;

/** Trace Markdown to the editor's document. */
export function markdownToDoc(source: string): JSONContent {
  let fence: string | null = null;
  const lines = source.split('\n').map((l) => {
    const f = FENCE.exec(l);
    if (f) fence = fence ? (l.trim().startsWith(fence) ? null : fence) : f[1];
    return !fence && EMPTY_TASK.test(l) ? `${l.trimEnd()} ${EMPTY}` : l;
  });
  const doc = clean(md().parse(lines.join('\n')));
  return doc.content?.length ? doc : { ...doc, content: [{ type: 'paragraph' }] };
}

const INLINE = new Set(['text', 'hardBreak', 'image', 'pageLink', 'mention', 'status', 'date', 'macroInline']);
/** The blocks that hold text themselves; every other block holds blocks. */
const TEXT_BLOCKS = new Set(['paragraph', 'heading', 'detailsSummary']);

/** The reader hands back a picture alone on its line with no paragraph around it, which the editor can't open. */
function wrapInline(content: JSONContent[]): JSONContent[] {
  const out: JSONContent[] = [];
  let line: JSONContent[] | null = null;
  for (const child of content) {
    if (!INLINE.has(child.type ?? '')) {
      line = null;
      out.push(child);
    } else if (line) line.push(child);
    else out.push({ type: 'paragraph', content: (line = [child]) });
  }
  return out;
}

/**
 * Tidies what the Markdown reader gives back: the stand-in text goes, a single new line inside
 * a paragraph becomes a line break, as Trace's reader draws it, and loose text gets its paragraph.
 */
function clean(node: JSONContent): JSONContent {
  if (!node.content || node.type === 'codeBlock') return node;
  const content: JSONContent[] = [];
  for (const child of node.content) {
    if (child.type !== 'text') {
      content.push(clean(child));
      continue;
    }
    const text = (child.text ?? '').replaceAll(EMPTY, '');
    if (!text) continue;
    if (child.marks?.some((m) => m.type === 'code')) {
      content.push({ ...child, text });
      continue;
    }
    text.split('\n').forEach((part, i) => {
      if (i) content.push({ type: 'hardBreak' });
      if (part) content.push({ ...child, text: part });
    });
  }
  return { ...node, content: TEXT_BLOCKS.has(node.type ?? '') ? content : wrapInline(content) };
}

/** The editor's document back to Trace Markdown, tidied the way pages are written. */
export function docToMarkdown(doc: JSONContent): string {
  return tidy(md().serialize(doc));
}

/** No runs of blank lines, no spaces at line ends outside code, and no blank lines at the ends. */
export function tidy(s: string): string {
  let fence: string | null = null;
  const out: string[] = [];
  for (const l of s.split('\n')) {
    const f = FENCE.exec(l);
    const inCode = fence !== null;
    if (f) fence = fence ? (l.trim().startsWith(fence) ? null : fence) : f[1];
    if (inCode || f) {
      out.push(l);
      continue;
    }
    // Spaces at the end of a line mean nothing in Trace's Markdown, except inside code.
    const line = l.trimEnd();
    if (!line && !out[out.length - 1]) continue;
    out.push(line);
  }
  while (out.length && !out[out.length - 1]) out.pop();
  return out.join('\n');
}

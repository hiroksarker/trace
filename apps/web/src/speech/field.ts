/** A place people write: a text box, or the rich editor. */
export type Field = HTMLTextAreaElement | HTMLElement;

/** The text box or editor this element belongs to, if people write sentences there. Search queries and code are typed. */
export function fieldOf(at: EventTarget | null): Field | null {
  if (!(at instanceof HTMLElement)) return null;
  if (at instanceof HTMLTextAreaElement) return at.readOnly || at.disabled || at.getAttribute('spellcheck') === 'false' ? null : at;
  return at.closest<HTMLElement>('.ProseMirror[contenteditable="true"]');
}

/** The words with the space they need after what is already there. */
export function spaced(before: string, text: string): string {
  // Chinese and Japanese put no spaces between sentences.
  const joined = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]$/.test(before);
  return !text || !before || /\s$/.test(before) || joined || /^[\s,.!?;:…।]/.test(text) ? text : ` ${text}`;
}

interface Editor {
  state: { selection: { $from: { parent: { textBetween(a: number, b: number, block?: string, leaf?: string): string }; parentOffset: number } } };
  commands: { insertContent(content: { type: 'text'; text: string }): boolean };
}

/** Writes at the cursor, as if typed. Works when the person has just clicked elsewhere, so nothing they said is lost. */
export function write(field: Field, text: string) {
  if (!text || !field.isConnected) return;
  if (field instanceof HTMLTextAreaElement) {
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const room = field.maxLength < 0 ? Infinity : field.maxLength - field.value.length + (end - start);
    const words = spaced(field.value.slice(0, start), text).slice(0, room);
    if (!words) return;
    // The browser's own typing keeps undo working, but only writes where the cursor is.
    if (document.activeElement === field && document.execCommand('insertText', false, words)) return;
    field.setRangeText(words, start, end, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  const editor = (field as HTMLElement & { editor?: Editor }).editor;
  if (!editor) return;
  const { parent, parentOffset } = editor.state.selection.$from;
  editor.commands.insertContent({ type: 'text', text: spaced(parent.textBetween(0, parentOffset, '\n', ' '), text) });
}

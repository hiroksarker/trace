import { tr } from '../i18n';
import { lazy, Suspense, useCallback, useMemo, useRef, useState } from 'react';
import type { DocEditorHandle } from '../editor/DocEditor';
import { fileTab } from './format';
import type { TicketEnv } from './bits';

const DocEditor = lazy(() => import('../editor/DocEditor').then((m) => ({ default: m.DocEditor })));

const MAX = 25 * 1024 * 1024;
const NO_PAGES: never[] = [];

/** The Docs editor for a ticket's text: a description or a comment. Pasted and dropped files go on the ticket. */
export function TextEditor({ env, initial, placeholder, saveLabel, onSave, onCancel, onDirty, note }: {
  env: TicketEnv;
  initial: string;
  placeholder: string;
  saveLabel: string;
  /** Saves the text; false keeps the editor open. */
  onSave: (markdown: string) => Promise<boolean>;
  onCancel: () => void;
  /** Whether the text has changed since it was opened. */
  onDirty?: (dirty: boolean) => void;
  note?: string;
}) {
  const { api, itemRef, projectKey } = env;
  const editor = useRef<DocEditorHandle>(null);
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef(false);
  const hold = useCallback((h: DocEditorHandle | null) => {
    editor.current = h;
    // Once its code has arrived and it has its height, all of it comes into view.
    if (h && !shown.current) {
      shown.current = true;
      setTimeout(() => box.current?.scrollIntoView({ block: 'nearest' }), 0);
    }
  }, []);
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState('');
  const people = useMemo(() => env.members.map((m) => ({ id: m.id, name: m.name || m.email, email: m.email })), [env.members]);

  const upload = async (files: File[]) => {
    setError('');
    for (const file of files) {
      if (file.size > MAX) {
        setError(tr(`${file.name} is larger than 25 MB.`));
        continue;
      }
      setUploading((n) => n + 1);
      try {
        const saved = await api.attach(itemRef, file);
        editor.current?.insertFile(saved.id, saved.file_name, fileTab(saved) === 'Images');
      } catch (e) {
        setError(`${file.name}: ${(e as Error).message}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };
  const save = async () => {
    const markdown = (editor.current?.markdown() ?? text).trim();
    if (saving) return;
    setSaving(true);
    await onSave(markdown);
    setSaving(false);
  };
  return (
    <div className="tk-editor" ref={box}>
      <Suspense fallback={<p className="meta">Opening the editor…</p>}>
        <DocEditor
          compact
          handle={hold}
          initial={initial}
          projectKey={projectKey}
          hooks={env.hooks}
          pages={NO_PAGES}
          people={people}
          findItems={(q) => api.pickItems(projectKey, q, 8)}
          placeholder={placeholder}
          onFiles={env.canEdit ? (f) => void upload(f) : undefined}
          onChange={(md) => (setText(md), onDirty?.(md.trim() !== initial.trim()))}
          onSave={() => void save()}
          toolbarEnd={env.canEdit && <button type="button" title="Add a picture or file" onClick={() => picker.current?.click()}>Attach</button>}
        />
      </Suspense>
      <input ref={picker} type="file" multiple hidden onChange={(e) => (void upload([...(e.target.files ?? [])]), (e.target.value = ''))} />
      {error && <p className="error">{error}</p>}
      <div className="tk-editor-foot">
        <button className="primary" disabled={saving || uploading > 0} onClick={() => void save()}>{saving ? 'Saving…' : saveLabel}</button>
        <button type="button" className="ghost" disabled={saving} onClick={onCancel}>Cancel</button>
        <span className="meta">{uploading > 0 ? 'Uploading…' : note}</span>
      </div>
    </div>
  );
}

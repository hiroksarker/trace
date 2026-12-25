import { useMemo, useState } from 'react';
import type { AiText, ItemDetail } from '../api';
import { Markdown, toggleTask } from '../Markdown';
import { Icon } from '../icons';
import type { TicketEnv } from './bits';
import { sameWords } from './format';
import { TextEditor } from './TextEditor';

/** The title, changed by clicking it: Enter saves, Escape puts it back. */
export function Title({ env, item, onDirty }: { env: TicketEnv; item: ItemDetail; onDirty: (what: string, dirty: boolean) => void }) {
  const [text, setText] = useState<string | null>(null);
  if (text === null) {
    return (
      <h1 className={`tk-title${env.canEdit ? ' can-edit' : ''}`}>
        {env.canEdit ? <button title="Click to change the title" onClick={() => setText(item.title)}>{item.title}</button> : item.title}
      </h1>
    );
  }
  const stop = () => (setText(null), onDirty('title', false));
  const save = async () => {
    const title = text.trim().replace(/\s+/g, ' ');
    if (!title || title === item.title) return stop();
    if (await env.run(() => env.api.patchItem(item.ref, { title }))) stop();
  };
  return (
    <form className="tk-title-edit" onSubmit={(e) => (e.preventDefault(), void save())}>
      <textarea
        autoFocus rows={Math.max(1, Math.ceil(text.length / 60))} value={text} maxLength={300} aria-label="Title"
        onFocus={(e) => e.target.select()}
        onChange={(e) => (setText(e.target.value), onDirty('title', e.target.value.trim() !== item.title))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.preventDefault(), void save());
          else if (e.key === 'Escape') (e.stopPropagation(), e.nativeEvent.stopImmediatePropagation(), stop());
        }}
      />
      <button className="primary" disabled={env.busy || !text.trim()}>Save</button>
      <button type="button" className="ghost" onClick={stop}>Cancel</button>
    </form>
  );
}

/** The description, written in the Docs editor. `improve` holds Claude's rewrite until the person takes or drops it. */
export function Description({ env, item, onDirty, improved, onImproved }: {
  env: TicketEnv; item: ItemDetail; onDirty: (what: string, dirty: boolean) => void;
  improved: AiText | null; onImproved: (text: AiText | null) => void;
}) {
  const [editing, setEditing] = useState<{ text: string; n: number; ai?: AiText } | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const dirty = (d: boolean) => (setUnsaved(d), onDirty('description', d));
  // Boxes tick right in the text, as they do on a Docs page.
  const { api, canEdit, run } = env;
  const hooks = useMemo(() => (canEdit
    ? { ...env.hooks, onToggleTask: (line: number, done: boolean) => void run(() => api.patchItem(item.ref, { description: toggleTask(item.description, line, done) })) }
    : env.hooks), [env.hooks, canEdit, api, run, item.ref, item.description]);
  const start = (text: string, ai?: AiText) => (setEditing({ text, n: Date.now(), ai }), dirty(text !== item.description));
  const stop = () => (setEditing(null), dirty(false));
  const save = async (description: string) => {
    const done = await env.run(() => env.api.patchItem(item.ref, { description }));
    const ai = editing ? editing.ai : improved;
    if (done && ai) env.api.aiOutcome(ai.callId, sameWords(ai.text, description) ? 'used' : 'edited');
    if (done) stop();
    return done;
  };
  return (
    <section className="tk-description" aria-label="Description">
      <div className="tk-section-head">
        <h3>Description {unsaved && <span className="tk-unsaved">• Unsaved changes</span>}</h3>
        {env.canEdit && !editing && <button className="ghost" onClick={() => start(item.description)}><Icon name="edit" /> Edit</button>}
      </div>
      {improved && !editing && (
        <div className="tk-ai" role="status">
          <div className="tk-ai-head"><Icon name="sparkle" /> <b>Suggested description</b></div>
          <Markdown source={improved.text} hooks={env.hooks} />
          <div className="tk-editor-foot">
            <button className="primary" disabled={env.busy} onClick={() => void save(improved.text).then((ok) => ok && onImproved(null))}>Replace the description</button>
            <button onClick={() => (start(improved.text, improved), onImproved(null))}>Edit it first</button>
            <button className="ghost" onClick={() => (env.api.aiOutcome(improved.callId, 'not_used'), onImproved(null))}>Discard</button>
            <span className="meta">Written by Claude. Nothing changes until you choose.</span>
          </div>
        </div>
      )}
      {editing ? (
        <TextEditor key={editing.n} env={env} initial={editing.text} placeholder="Describe the work. Type / for headings, lists, tables and panels" saveLabel="Save" onDirty={(d) => dirty(d || editing.text !== item.description)} onCancel={() => (editing.ai && env.api.aiOutcome(editing.ai.callId, 'not_used'), stop())} onSave={save} />
      ) : item.description ? (
        <div className="tk-text"><Markdown source={item.description} hooks={hooks} /></div>
      ) : env.canEdit ? (
        <button className="tk-empty" onClick={() => start('')}>Add a description…</button>
      ) : (
        <p className="meta">No description.</p>
      )}
    </section>
  );
}

import { tr } from '../i18n';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import type { Api, Project, ReleaseDetail, ReleaseFields, ReleaseItem } from '../api';
import { Markdown } from '../Markdown';
import { copyText } from '../ticket/bits';
import { releaseNotes } from './notes';

function Modal({ title, wide, onClose, children }: { title: string; wide?: boolean; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal rp-modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** Release notes made from the tickets, to copy or keep as a Wiki page. */
export function NotesDialog({ api, project, release, items, canWriteDocs, onOpenDoc, onClose }: {
  api: Api; project: Project; release: ReleaseDetail; items: ReleaseItem[]; canWriteDocs: boolean; onOpenDoc: (ref: string) => void; onClose: () => void;
}) {
  const [doneOnly, setDoneOnly] = useState(true);
  const [keys, setKeys] = useState(true);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const text = useMemo(() => releaseNotes(items, { doneOnly, keys }), [items, doneOnly, keys]);
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const page = await api.createDoc(project.key, { title: tr(`${release.name} release notes`), emoji: '🚀', body: text });
      onOpenDoc(`${project.key}-DOC-${page.number}`);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };
  return (
    <Modal title={`Release notes for ${release.name}`} wide onClose={onClose}>
      <div className="rp-notes-options">
        <label><input type="checkbox" checked={doneOnly} onChange={(e) => setDoneOnly(e.target.checked)} /> Only finished work</label>
        <label><input type="checkbox" checked={keys} onChange={(e) => setKeys(e.target.checked)} /> Show ticket keys</label>
      </div>
      <div className="rp-notes">{text ? <Markdown source={text} /> : <p className="meta">{doneOnly ? 'Nothing in this release is finished yet.' : 'This release has no work items yet.'}</p>}</div>
      {error && <p className="error">{error}</p>}
      <div className="modal-actions">
        <span className="spacer" />
        <button onClick={onClose}>Close</button>
        <button disabled={!text} onClick={() => void copyText(text).then((ok) => (setCopied(ok), setTimeout(() => setCopied(false), 1500)))}>{copied ? 'Copied' : 'Copy as Markdown'}</button>
        {canWriteDocs && <button className="primary" disabled={!text || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save as a Wiki page'}</button>}
      </div>
    </Modal>
  );
}

/** Asks what Jira asks before a release goes out: its date, and what happens to unfinished work. */
export function ReleaseItDialog({ project, release, busy, onRelease, onClose }: {
  project: Project; release: ReleaseDetail; busy: boolean; onRelease: (f: ReleaseFields) => void; onClose: () => void;
}) {
  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const [date, setDate] = useState(release.release_date ?? today());
  const [to, setTo] = useState('');
  const left = release.progress.todo + release.progress.inProgress;
  const others = project.releases.filter((r) => r.id !== release.id && r.status !== 'released' && !r.archived);
  const waiting = release.approvers.filter((a) => a.status !== 'approved');
  return (
    <Modal title={`Release ${release.name}`} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), onRelease({ released: true, targetDate: date || null, ...(to ? { moveUnfinishedTo: to } : {}) }))}>
        {waiting.length > 0 && <p className="sprint-warn">Not approved yet by {waiting.map((a) => a.name).join(', ')}.</p>}
        {left > 0 && (
          <label>
            {left} work item{left === 1 ? ' is' : 's are'} not done
            <select value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Leave {left === 1 ? 'it' : 'them'} in this release</option>
              {others.map((r) => <option key={r.id} value={r.id}>Move to {r.name}</option>)}
            </select>
          </label>
        )}
        <label>Release date<input type="date" value={date} min={release.start_date ?? undefined} onChange={(e) => setDate(e.target.value)} /></label>
        <div className="modal-actions">
          <span className="spacer" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>Release</button>
        </div>
      </form>
    </Modal>
  );
}

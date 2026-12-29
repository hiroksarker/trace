import { useCallback, useEffect, useState } from 'react';
import type { Api, TestPicture } from '../api';
import { tr } from '../i18n';
import { PictureActions, PictureCompare, PictureDialog } from '../PictureCompare';
import { errorOf, when } from './shared';

/** Pages that look different from their approved pictures. A person says whether that was meant. */
export function Pictures({ api, projectKey, canDecide, onOpenRun }: { api: Api; projectKey: string; canDecide: boolean; onOpenRun: (ref: string) => void }) {
  const [list, setList] = useState<TestPicture[] | null>(null);
  const [open, setOpen] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(() => api.pictures(projectKey).then(setList, (e) => setError(errorOf(e))), [api, projectKey]);
  useEffect(() => void load(), [load]);
  if (!list) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;
  const waiting = list.filter((p) => p.status !== 'same');
  const settled = list.filter((p) => p.status === 'same');
  const remove = (p: TestPicture) => api.removePicture(projectKey, p.id).then(() => (setNote(tr(`Forgot “${p.name}”. The next run takes a new picture to approve.`)), load()), (e) => setError(errorOf(e)));
  const about = (p: TestPicture) => (
    <span className="meta">
      <span className="mono">{p.caseRef}</span> {p.title} · Step {p.step}{p.runRef && <> · <button className="link" onClick={() => onOpenRun(p.runRef!)}>{p.runRef}</button></>} · {when(p.seenAt)}
    </span>
  );
  return (
    <div className="tm-page autotests">
      <div className="auto-bar"><p className="meta">A test with the step <code>Page looks like "Checkout"</code> compares the page with the picture you approved. What changed waits here for you.</p></div>
      {note && <p className="meta" role="status">{note}</p>}
      {error && <p className="error">{error}</p>}
      {!waiting.length && (
        <div className="empty-state">
          <h3>{list.length ? 'Every page looks as approved' : 'No pictures yet'}</h3>
          {!list.length && <p className="meta">Add the step to a test and run it. The first picture waits here for you to approve.</p>}
        </div>
      )}
      {waiting.map((p) => (
        <section key={p.id} className="tile pic-tile">
          <div className="auto-head">
            <div>
              <h3>{p.name} <span className="badge">{{ new: tr('New'), changed: tr('Changed'), bug: tr('Marked as a bug'), same: '' }[p.status]}</span></h3>
              {about(p)}
            </div>
            {canDecide && !p.approvedVersion && <button className="link danger-link" onClick={() => void remove(p)}>Forget</button>}
            {canDecide && (
              <PictureActions
                key={p.latestVersion} api={api} projectKey={projectKey} picture={p}
                onDone={(what) => (setNote(what === 'approved' ? tr(`“${p.name}” should look like this from now on.`) : tr(`“${p.name}” keeps its approved picture. The test fails until the page matches it again.`)), void load())}
              />
            )}
          </div>
          <div className={p.approvedVersion ? '' : 'pic-new'}><PictureCompare api={api} projectKey={projectKey} picture={p} /></div>
        </section>
      ))}
      {settled.length > 0 && (
        <section className="tile">
          <h3>Approved</h3>
          <div className="pic-grid">
            {settled.map((p) => (
              <div key={p.id} className="pic-card">
                <PictureCompare api={api} projectKey={projectKey} picture={p} />
                <b>{p.name}</b>
                <span className="meta"><span className="mono">{p.caseRef}</span> {p.title}</span>
                <span className="meta">{p.approvedBy}{p.approvedAt && <> · {when(p.approvedAt)}</>}</span>
                <span className="actions-line">
                  <button className="link" onClick={() => setOpen(p.id)}>Show larger</button>
                  {canDecide && <button className="link danger-link" onClick={() => void remove(p)}>Forget</button>}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
      {open && <PictureDialog api={api} projectKey={projectKey} id={open} onClose={() => setOpen('')} />}
    </div>
  );
}

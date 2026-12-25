import { tr } from '../i18n';
import { useCallback, useEffect, useState } from 'react';
import type { Api, SharedSteps } from '../api';
import { Icon } from '../icons';
import { blankStep, fromDraft, toDraft } from './repeat';
import { StepsEditor } from './StepsEditor';
import './repeat.css';

type Uses = Awaited<ReturnType<Api['sharedStepsUses']>>;
const cases = (n: number) => tr(`${n} test case${n === 1 ? '' : 's'}`);

/** Steps written once and used in many cases: change them here and every case follows. */
export function SharedStepsPage({ api, projectKey, canManage, openId, onOpenCases }: {
  api: Api; projectKey: string; canManage: boolean; openId?: string; onOpenCases: () => void;
}) {
  const [sets, setSets] = useState<SharedSteps[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState(openId ?? '');
  const [uses, setUses] = useState<Uses | null>(null);
  const [removing, setRemoving] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(() => api.sharedSteps(projectKey).then(setSets, (e) => setError(e.message)), [api, projectKey]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    setUses(null);
    if (open) api.sharedStepsUses(projectKey, open).then(setUses, (e) => setError(e.message));
  }, [api, projectKey, open, sets]);

  const saved = (updated: { cases: number; drafts: number }) => {
    setEditing(null);
    setNote(tr(updated.cases ? `Saved, and ${cases(updated.cases)} updated.${updated.drafts ? ` ${updated.drafts} went back to Draft for another review.` : ''}` : 'Saved.'));
    void load();
  };
  const remove = async (s: SharedSteps) => {
    try {
      const done = await api.deleteSharedSteps(projectKey, s.id);
      setNote(tr(`Deleted “${s.title}”.${done.cases ? ` ${cases(done.cases)} kept the steps as their own.` : ''}`));
      setRemoving('');
      void load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (!sets) return error ? <p className="error">{error}</p> : null;
  return (
    <div className="shared-page">
      <div className="shared-bar">
        <p className="meta">Write steps such as “Sign in as a shopper” once. Change them here and every test case that uses them changes too.</p>
        <span className="spacer" />
        {canManage && sets.length > 0 && <button className="primary" onClick={() => (setEditing('new'), setNote(''))}><Icon name="plus" /> Add shared steps</button>}
      </div>
      {note && <p className="meta" role="status">{note}</p>}
      {error && <p className="error">{error}</p>}
      {editing === 'new' && <SetForm api={api} projectKey={projectKey} onSaved={saved} onCancel={() => setEditing(null)} />}
      {!sets.length && editing !== 'new' && (
        <div className="empty-state">
          <h3>No shared steps yet</h3>
          <p className="meta">Start with the steps you copy most, such as signing in.</p>
          {canManage && <button className="primary" onClick={() => setEditing('new')}>Add shared steps</button>}
        </div>
      )}
      {sets.map((s) =>
        editing === s.id ? (
          <SetForm key={s.id} api={api} projectKey={projectKey} set={s} onSaved={saved} onCancel={() => setEditing(null)} />
        ) : (
          <section key={s.id} className="tile shared-set">
            <div className="shared-set-head">
              <button className="shared-name" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? '' : s.id)}>
                <span className={`twisty ${open === s.id ? 'open' : ''}`}><Icon name="chevron" /></span> <b>{s.title}</b>
              </button>
              <span className="meta">{s.steps.length} step{s.steps.length === 1 ? '' : 's'} · {s.cases ? `used by ${cases(s.cases)}` : 'not used yet'}</span>
              <span className="spacer" />
              {canManage && (
                <>
                  <button onClick={() => (setEditing(s.id), setNote(''))}><Icon name="edit" /> Edit</button>
                  <button className="danger-link" onClick={() => setRemoving(s.id)}>Delete</button>
                </>
              )}
            </div>
            {removing === s.id && (
              <div className="tk-confirm" role="alertdialog" aria-label={`Delete ${s.title}?`}>
                <span>Delete these shared steps? {s.cases ? `${cases(s.cases)} will keep the steps as their own.` : 'No test case uses them.'}</span>
                <button className="danger" onClick={() => void remove(s)}>Delete</button>
                <button className="ghost" onClick={() => setRemoving('')}>Keep them</button>
              </div>
            )}
            {open === s.id && (
              <>
                <table className="steps-view">
                  <thead><tr><th>#</th><th>Step</th><th>Test data</th><th>Expected result</th></tr></thead>
                  <tbody>
                    {s.steps.map((x, i) => (
                      <tr key={i}><td className="num">{i + 1}</td><td className="prewrap">{x.action}</td><td className="prewrap mono-ish">{x.data}</td><td className="prewrap">{x.expected}</td></tr>
                    ))}
                  </tbody>
                </table>
                {uses && uses.length > 0 && (
                  <p className="shared-uses">
                    <span className="meta">Used by</span>{' '}
                    {uses.slice(0, 30).map((u) => <span key={u.ref} className="chip" title={u.title}><span className="mono">{u.ref}</span> {u.title}</span>)}
                    {uses.length > 30 && <span className="meta">and {uses.length - 30} more</span>}
                    <button className="link" onClick={onOpenCases}>Open test cases</button>
                  </p>
                )}
              </>
            )}
          </section>
        ),
      )}
    </div>
  );
}

function SetForm({ api, projectKey, set, onSaved, onCancel }: {
  api: Api; projectKey: string; set?: SharedSteps; onSaved: (updated: { cases: number; drafts: number }) => void; onCancel: () => void;
}) {
  const [title, setTitle] = useState(set?.title ?? '');
  const [steps, setSteps] = useState(() => (set ? toDraft(set.steps) : [blankStep()]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = title.trim() && steps.some((s) => s.action.trim()) && !steps.some((s) => s.expected.trim() && !s.action.trim());
  return (
    <form
      className="tile case-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          onSaved((await api.saveSharedSteps(projectKey, { title: title.trim(), steps: fromDraft(steps) }, set?.id)).updated);
        } catch (err) {
          setError((err as Error).message);
          setBusy(false);
        }
      }}
    >
      <h3>{set ? `Edit “${set.title}”` : 'Add shared steps'}</h3>
      <div className="form-grid">
        <label className="wide">Name<input value={title} required maxLength={200} autoFocus placeholder="Sign in as a shopper" onChange={(e) => setTitle(e.target.value)} /></label>
      </div>
      <StepsEditor steps={steps} sets={[]} onChange={setSteps} canShare={false} />
      {!!set?.cases && <p className="case-gaps">Saving changes these steps in {cases(set.cases)}.</p>}
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={busy || !ready}>{busy ? 'Saving…' : set?.cases ? `Save and update ${cases(set.cases)}` : 'Save'}</button>
      </div>
    </form>
  );
}

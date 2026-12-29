import { useCallback, useEffect, useState } from 'react';
import type { Api, StepHeal } from '../api';
import { Shot } from '../BrowserRun';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { errorOf, when } from './shared';

/** Buttons and fields a runner found under a new name. A person says whether the test should follow. */
export function Heals({ api, projectKey, canDecide, onOpenRun }: { api: Api; projectKey: string; canDecide: boolean; onOpenRun: (ref: string) => void }) {
  const [list, setList] = useState<StepHeal[] | null>(null);
  const [zoom, setZoom] = useState('');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(() => api.heals(projectKey).then(setList, (e) => setError(errorOf(e))), [api, projectKey]);
  useEffect(() => void load(), [load]);
  if (!list) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;
  const decide = async (h: StepHeal, accept: boolean) => {
    setBusy(h.id);
    setError('');
    setNote('');
    try {
      await api.decideHeal(projectKey, h.id, accept);
      setNote(tr(accept ? `${h.caseRef} now says “${h.found}”.` : `Kept “${h.was}” in ${h.caseRef}. You won't be asked about “${h.found}” again.`));
      await load();
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setBusy('');
    }
  };
  const waiting = list.filter((h) => h.status === 'waiting');
  const decided = list.filter((h) => h.status !== 'waiting');
  return (
    <div className="tm-page autotests">
      <div className="auto-bar"><p className="meta">When a button or field was renamed, the runner finds it again and the test carries on. Check that it is the same thing, then update the test.</p></div>
      {note && <p className="meta" role="status">{note}</p>}
      {error && <p className="error">{error}</p>}
      {!waiting.length && (
        <div className="empty-state">
          <h3>Nothing to check</h3>
          <p className="meta">Renamed buttons and fields show here after a run of a suite with Heal steps on.</p>
        </div>
      )}
      {waiting.map((h) => (
        <section key={h.id} className="tile heal">
          {h.shot ? <Shot api={api} id={h.shot} alt={tr(`Step ${h.step}`)} onZoom={setZoom} /> : <span className="shot empty" />}
          <div>
            <p className="heal-names"><s>{h.was}</s> <Icon name="arrow" /> <b>{h.found}</b></p>
            <span><span className="mono">{h.caseRef}</span> {h.title}</span>
            <span className="meta">
              Step {h.step} · seen {h.times} time{h.times === 1 ? '' : 's'}{h.runRef && <> · last in <button className="link" onClick={() => onOpenRun(h.runRef!)}>{h.runRef}</button></>}
            </span>
          </div>
          {canDecide && (
            <span className="auto-actions">
              <button className="primary" disabled={!!busy} onClick={() => void decide(h, true)}>Update the test</button>
              <button disabled={!!busy} onClick={() => void decide(h, false)}>Keep the old name</button>
            </span>
          )}
        </section>
      ))}
      {decided.length > 0 && (
        <section className="tile">
          <h3>Decided in the last 30 days</h3>
          <table className="results">
            <thead><tr><th>Test</th><th>Name</th><th>Decision</th><th>When</th></tr></thead>
            <tbody>
              {decided.map((h) => (
                <tr key={h.id}>
                  <td><span className="mono">{h.caseRef}</span> {h.title}</td>
                  <td>{h.was} → {h.found}</td>
                  <td>{h.status === 'accepted' ? 'Updated' : 'Kept the old name'} <span className="meta">{h.decidedBy}</span></td>
                  <td className="meta">{h.decidedAt && when(h.decidedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {zoom && <div className="modal-back" onClick={() => setZoom('')}><img className="zoomed" src={zoom} alt="Screenshot" /></div>}
    </div>
  );
}

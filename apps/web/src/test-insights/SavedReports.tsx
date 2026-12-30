import { useEffect, useState } from 'react';
import type { Api, Milestone, ReportScope, RunRow, SavedReport, SavedReportRow } from '../api';
import { locale, tr } from '../i18n';
import { StatusBar } from '../TestRun';
import { ReportView } from './ReleaseReport';

type Nav = { api: Api; projectKey: string; onOpen: (ref: string) => void; onOpenRun: (run: string) => void };

/** Release reports: make one for a milestone or chosen runs, and read the saved ones. */
export function ReleaseReports(nav: Nav) {
  const { api, projectKey } = nav;
  const [list, setList] = useState<SavedReportRow[] | null>(null);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [by, setBy] = useState<'milestone' | 'runs'>('milestone');
  const [milestone, setMilestone] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [scope, setScope] = useState<ReportScope | null>(null);
  const [saved, setSaved] = useState<SavedReport | null>(null);
  const [error, setError] = useState('');
  const load = () => api.savedReports(projectKey).then(setList, (e) => setError(e.message));
  useEffect(() => {
    load();
    api.milestones(projectKey).then((all) => {
      const used = all.filter((m) => m.runs.length);
      setMilestones(used);
      setMilestone((used.find((m) => m.status !== 'released') ?? used[0])?.id ?? '');
      if (!used.length) setBy('runs');
    }, () => setMilestones([]));
    api.testRuns(projectKey).then((l) => setRuns([...l.open, ...l.completed]), () => setRuns([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, projectKey]);

  if (scope || saved) {
    const title = scope?.milestone ? tr(`Release ${milestones.find((m) => m.id === scope.milestone)?.name ?? ''}`) : tr('Test report');
    return (
      <div>
        <button className="link ti-back" onClick={() => (setScope(null), setSaved(null), load())}>← All release reports</button>
        <ReportView
          {...nav} scope={scope ?? undefined} saved={saved ?? undefined} title={title}
          onSaved={(r) => (setSaved(r), setScope(null))} onGone={() => (setSaved(null), load())}
        />
      </div>
    );
  }
  const ready = by === 'milestone' ? !!milestone : picked.length > 0;
  return (
    <>
      <section className="tile">
        <h3>New report</h3>
        {!runs.length ? <p className="meta">A report needs a test run. Add one under Test runs & results.</p> : (
          <>
            <div className="ti-new">
              <div className="ti-switch" role="radiogroup" aria-label="What the report is about">
                <button role="radio" aria-checked={by === 'milestone'} disabled={!milestones.length} onClick={() => setBy('milestone')}>A milestone</button>
                <button role="radio" aria-checked={by === 'runs'} onClick={() => setBy('runs')}>Chosen runs</button>
              </div>
              {by === 'milestone' && (
                <select value={milestone} aria-label="Milestone" onChange={(e) => setMilestone(e.target.value)}>
                  {milestones.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              )}
              <button className="primary" disabled={!ready} onClick={() => setScope(by === 'milestone' ? { milestone } : { runs: picked })}>Show report</button>
            </div>
            {by === 'runs' && (
              <div className="ti-picks">
                {runs.map((r) => (
                  <label key={r.ref}>
                    <input
                      type="checkbox" checked={picked.includes(r.ref)} disabled={picked.length >= 50 && !picked.includes(r.ref)}
                      onChange={() => setPicked(picked.includes(r.ref) ? picked.filter((x) => x !== r.ref) : [...picked, r.ref])}
                    />
                    <span><span className="mono">{r.ref}</span> {r.name}</span>
                  </label>
                ))}
              </div>
            )}
          </>
        )}
      </section>
      <section className="tile">
        <h3>Saved reports</h3>
        {error && <p className="error">{error}</p>}
        {list && !list.length && <p className="meta">None yet. A saved report keeps its numbers, so it still says later what you knew on the day.</p>}
        {!!list?.length && (
          <div className="table-scroll">
            <table className="results ti-defects">
              <thead><tr><th>Report</th><th>Passed</th><th>Numbers of</th><th>Who sees it</th></tr></thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <button className="link" onClick={() => api.savedReport(projectKey, r.id).then(setSaved, (e) => setError(e.message))}>{r.name}</button>
                      <div className="meta">{r.milestone ? `Milestone ${r.milestone}` : r.runs === 1 ? '1 run' : `${r.runs} runs`}</div>
                    </td>
                    <td className="bar-cell"><StatusBar c={r.counts} /></td>
                    <td>{new Date(r.made_at).toLocaleDateString(locale, { dateStyle: 'medium' })}</td>
                    <td>{!r.shared ? 'Only you' : r.mine ? 'Everyone, shared by you' : `Everyone, shared by ${r.owner}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

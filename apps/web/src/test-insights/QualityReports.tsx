import { useEffect, useState, type ReactNode } from 'react';
import type { Api, DefectsReport, FailingReport, TestersReport } from '../api';
import { locale, tr } from '../i18n';
import { STATUS } from '../TestRun';
import { DefectsTab, Figure } from './Insights';
import { percent, span } from './words';

type Nav = { api: Api; projectKey: string; onOpen: (ref: string) => void; onOpenRun: (run: string) => void };

/** A report over a period: the choice of days, loading and errors are the same for each. */
function Period<T>({ load, title, children }: { load: (days: number) => Promise<T>; title: string; children: (r: T) => ReactNode }) {
  const [days, setDays] = useState(30);
  const [r, setR] = useState<T | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let here = true;
    load(days).then((x) => here && (setR(x), setError('')), (e) => here && setError(e.message));
    return () => void (here = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);
  return (
    <section className="tile wide ti">
      <div className="ti-head">
        <h3>{title}</h3>
        <span className="spacer" />
        <select value={days} aria-label="Period" onChange={(e) => setDays(Number(e.target.value))}>
          {[7, 14, 30, 90, 365].map((n) => <option key={n} value={n}>Last {n} days</option>)}
        </select>
      </div>
      {error ? <p className="error">{error}</p> : r ? children(r) : <p className="meta">Loading…</p>}
    </section>
  );
}

export function Defects({ api, projectKey, onOpen, onOpenRun }: Nav) {
  return (
    <Period<DefectsReport> title={tr('Bugs found by tests')} load={(d) => api.defectsReport(projectKey, d)}>
      {(r) => {
        const max = Math.max(1, ...r.sections.map((s) => s.open + s.closed));
        return (
          <>
            <div className="ti-figures">
              <Figure label="Open" value={r.open} tone={r.severity.critical ? 'bad' : undefined} note={r.severity.critical === 1 ? '1 critical' : `${r.severity.critical} critical`} />
              <Figure label="Major" value={r.severity.major} />
              <Figure label="Minor or not set" value={r.severity.minor + r.severity.none} />
              <Figure label="Closed" value={r.closed} note="Found in this period" />
            </div>
            {r.sections.length > 0 && (
              <section>
                <h4>Where they are</h4>
                <div className="ti-bars">
                  {r.sections.map((s) => (
                    <div key={s.section} title={`${s.open} open, ${s.closed} closed`}>
                      <span>{s.section || tr('(No feature)')}</span>
                      <span className="track">
                        <i className="open" style={{ width: `${(s.open / max) * 100}%` }} />
                        <i className="closed" style={{ width: `${(s.closed / max) * 100}%` }} />
                      </span>
                      <span className="num">{s.open + s.closed}</span>
                    </div>
                  ))}
                </div>
                <div className="ti-legend plain"><span><i className="open" />Open</span><span><i className="closed" />Closed</span></div>
              </section>
            )}
            <DefectsTab defects={r.list} showRun onOpen={onOpen} onOpenRun={onOpenRun} empty={tr('No open bugs, and none closed in this period.')} />
          </>
        );
      }}
    </Period>
  );
}

export function Workload({ api, projectKey }: Nav) {
  return (
    <Period<TestersReport> title={tr('Tester workload')} load={(d) => api.testersReport(projectKey, d)}>
      {(r) => {
        const max = Math.max(1, ...r.people.map((p) => p.left));
        return !r.people.length ? <p className="meta">No results in this period, and no tests assigned.</p> : (
          <>
            <div className="table-scroll">
              <table className="results">
                <thead>
                  <tr>
                    <th>Person</th><th className="num">Results</th><th className="num">Passed</th><th className="num">Failed</th><th className="num">Bugs filed</th>
                    <th className="num">Days tested</th><th className="num">Time</th><th>Still to do in open runs</th>
                  </tr>
                </thead>
                <tbody>
                  {r.people.map((p) => (
                    <tr key={p.name}>
                      <td>{p.name}</td><td className="num">{p.results}</td><td className="num">{p.passed}</td><td className="num">{p.failed}</td><td className="num">{p.bugs}</td>
                      <td className="num">{p.days}</td><td className="num">{p.ms ? span(p.ms) : ''}</td>
                      <td className="ti-load"><i style={{ width: `${(p.left / max) * 60}%` }} /> {p.left}{p.left > 0 && <span className="meta"> {p.runs === 1 ? 'in 1 run' : `in ${p.runs} runs`}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="meta">{r.unassigned === 1 ? '1 test in an open run has no tester.' : `${r.unassigned} tests in open runs have no tester.`} Every result counts, also one that a later result replaced.</p>
          </>
        );
      }}
    </Period>
  );
}

export function Failing({ api, projectKey, onOpen, onOpenRun }: Nav) {
  return (
    <Period<FailingReport> title={tr('Cases that fail most')} load={(d) => api.failingReport(projectKey, d)}>
      {(r) => !r.cases.length ? <p className="meta">Nothing failed in this period.</p> : (
        <div className="table-scroll">
          <table className="results ti-defects">
            <thead><tr><th>Case</th><th className="num">Failed</th><th>Last results</th><th>Last failure</th><th>Open bugs</th></tr></thead>
            <tbody>
              {r.cases.map((c) => (
                <tr key={c.ref}>
                  <td>
                    <span className="mono">{c.ref}</span> {c.title}
                    <div className="meta">{c.feature || tr('(No feature)')}{c.flips >= 3 && <> · {`switched ${c.flips} times, so it may be flaky`}</>}</div>
                  </td>
                  <td className="num">{percent(c.failed, c.runs)}%<div className="meta">{`${c.failed} of ${c.runs}`}</div></td>
                  <td>
                    <span className="ti-dots" role="img" aria-label={c.last.map((s) => STATUS[s].label).join(', ')} title="Oldest to newest">
                      {c.last.map((s, i) => <i key={i} className={s} style={{ background: STATUS[s].color }} />)}
                    </span>
                  </td>
                  <td>
                    <button className="link" onClick={() => onOpenRun(c.run)}>{c.run}</button> <span className="meta">{new Date(c.last_failed).toLocaleDateString(locale, { month: 'short', day: 'numeric' })}</span>
                    {c.message && <div className="note">{c.message.split('\n')[0]}</div>}
                  </td>
                  <td>{c.bugs.length ? c.bugs.map((b) => <button key={b} className="link mono" onClick={() => onOpen(b)}>{b}</button>) : <span className="meta">None</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Period>
  );
}

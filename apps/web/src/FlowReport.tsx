import { tr } from './i18n';
import { useEffect, useState } from 'react';
import type { Api, FlowReport as Report } from './api';

const DAYS = [7, 14, 30, 90];

/** "3.5 h", "2.1 d": hours under two days, days after. */
export const duration = (h: number) => (h < 48 ? `${h.toFixed(h < 10 ? 1 : 0)} h` : `${(h / 24).toFixed(1)} d`);

/**
 * The flow report: how long work sits in each status and how often it comes back to one.
 * When statuses say who owns the next step, a long wait in "Ready for QA" is time waiting on QA,
 * and items that keep returning to Fix Required show where quality slips.
 */
export function FlowReport({ api, projectKey, onOpen }: { api: Api; projectKey: string; onOpen: (ref: string) => void }) {
  const [days, setDays] = useState(30);
  const [query, setQuery] = useState('');
  const [applied, setApplied] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setError('');
    api.flow(projectKey, days, applied).then(setReport, (e) => setError((e as Error).message));
  }, [api, projectKey, days, applied]);

  const max = Math.max(1, ...(report?.states ?? []).map((s) => s.avgHours));
  return (
    <div className="flow-report">
      <div className="board-tools">
        <form
          className="find flow-query"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(query.trim());
          }}
        >
          <input
            className="mono"
            aria-label="Only items matching"
            placeholder='Only items matching, such as issuetype = Story'
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </form>
        <div className="seg" role="radiogroup" aria-label="Period">
          {DAYS.map((d) => (
            <button key={d} role="radio" aria-checked={days === d} className={days === d ? 'on' : ''} onClick={() => setDays(d)}>
              {d} days
            </button>
          ))}
        </div>
        <span className="spacer" />
        {report && <span className="count">{report.items} items</span>}
      </div>
      {error && <p className="error">{error}</p>}
      {report && (
        <>
          <section className="tile wide">
            <h3>Time in each status</h3>
            <p className="meta">
              Over the last {report.days} days. Average and median are per stay; "came back" counts items that entered the status more
              than once, such as a second pass through review after Fix Required.
            </p>
            <table className="flow-table">
              <thead>
                <tr>
                  <th>Status</th>
                  <th className="num">Items</th>
                  <th className="num">Entries</th>
                  <th>Average stay</th>
                  <th className="num">Median</th>
                  <th className="num">In it now</th>
                  <th className="num">Came back</th>
                </tr>
              </thead>
              <tbody>
                {report.states.map((s) => (
                  <tr key={s.state} className={s.side ? 'side-row' : ''}>
                    <td>
                      <i className={`stage-dot ${s.stage ?? 'backlog'}`} /> {tr(s.state)}
                      {s.side && <span className="meta"> side</span>}
                    </td>
                    <td className="num">{s.items}</td>
                    <td className="num">{s.entries}</td>
                    <td className="flow-bar-cell" title={`${tr(s.state)}: ${duration(s.avgHours)} on average, ${duration(s.totalHours)} in all`}>
                      <span className="flow-bar" style={{ width: `${(80 * s.avgHours) / max}%` }} />
                      <span className="flow-bar-value">{duration(s.avgHours)}</span>
                    </td>
                    <td className="num">{duration(s.medianHours)}</td>
                    <td className="num">{s.now}</td>
                    <td className={`num ${s.reentered ? 'warn' : ''}`}>{s.reentered}</td>
                  </tr>
                ))}
                {!report.states.length && (
                  <tr>
                    <td colSpan={7} className="meta">
                      No status changes in this period.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
          <section className="tile wide">
            <h3>Items that came back</h3>
            <p className="meta">Work that returned to a status it had left, most returns first.</p>
            {report.loops.length === 0 ? (
              <p className="meta">None in this period.</p>
            ) : (
              <ul className="flow-loops">
                {report.loops.map((l) => (
                  <li key={l.ref}>
                    <button className="link mono" onClick={() => onOpen(l.ref)}>
                      {l.ref}
                    </button>{' '}
                    <span className="flow-loop-title">{l.title}</span>
                    {l.state && <span className="meta"> · now {tr(l.state)}</span>}
                    <span className="flow-loop-chips">
                      {Object.entries(l.loops).map(([state, n]) => (
                        <span key={state} className="label">
                          {state} ×{n + 1}
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

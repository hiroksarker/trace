import { locale, tr } from './i18n';
import { useEffect, useState } from 'react';
import type { ActivityReport, Api, ComparisonReport, DistributionReport, ResultStatus, RunRow } from './api';
import { ReportsOverview } from './TestManagement';
import { Defects, Failing, Workload } from './test-insights/QualityReports';
import { ReleaseReports } from './test-insights/SavedReports';
import { STATUS, StatusPill } from './TestRun';

type Nav = { api: Api; projectKey: string; onOpen: (ref: string) => void; onOpenRun: (run: string) => void };

const REPORTS = [
  { id: 'overview', label: tr('Overview'), group: tr('Summary'), help: tr('Status by section, traceability, ticket coverage and defects.') },
  { id: 'release', label: tr('Release report'), group: tr('Summary'), help: tr('How testing went for a milestone or chosen runs, on one page to print, share and keep.') },
  { id: 'comparison', label: tr('Comparison for cases'), group: tr('Results'), help: tr('Each case across several runs, so regressions stand out.') },
  { id: 'failing', label: tr('Cases that fail most'), group: tr('Results'), help: tr('Where failures come back, with the last results of each case.') },
  { id: 'defects', label: tr('Bugs found'), group: tr('Results'), help: tr('Bugs filed from failed tests: how bad, where, and which are still open.') },
  { id: 'testers', label: tr('Tester workload'), group: tr('People'), help: tr('What each person tested, and what is still waiting for them.') },
  { id: 'distribution', label: tr('Property distribution'), group: tr('Cases'), help: tr('Cases by type, priority, status and section; tests by tester.') },
  { id: 'activity', label: tr('Activity summary'), group: tr('Cases'), help: tr('Cases written and changed, and results recorded, per day and person.') },
] as const;
type ReportId = (typeof REPORTS)[number]['id'];

/** Test Management Reports, with TestRail's report templates beside the summary. */
export function Reports(nav: Nav) {
  const [tab, setTab] = useState<ReportId>('overview');
  const current = REPORTS.find((r) => r.id === tab)!;
  return (
    <div className="reports-shell">
      <div className="report-tabs" role="tablist">
        {REPORTS.map((r) => (
          <button key={r.id} role="tab" aria-selected={tab === r.id} className={tab === r.id ? 'on' : ''} onClick={() => setTab(r.id)}>
            <span className="meta">{r.group}</span> {r.label}
          </button>
        ))}
      </div>
      {tab !== 'overview' && <p className="meta report-help">{current.help}</p>}
      {tab === 'overview' && <ReportsOverview {...nav} />}
      {tab === 'release' && <ReleaseReports {...nav} />}
      {tab === 'failing' && <Failing {...nav} />}
      {tab === 'defects' && <Defects {...nav} />}
      {tab === 'testers' && <Workload {...nav} />}
      {tab === 'comparison' && <Comparison {...nav} />}
      {tab === 'distribution' && <Distribution {...nav} />}
      {tab === 'activity' && <Activity {...nav} />}
    </div>
  );
}

const TREND: Record<ComparisonReport['cases'][number]['trend'], string> = {
  regressed: tr('Regressed'), fixed: tr('Fixed'), changed: tr('Changed'), same: '', untested: '',
};

function Comparison({ api, projectKey, onOpenRun }: Nav) {
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [r, setR] = useState<ComparisonReport | null>(null);
  const [only, setOnly] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    api.testRuns(projectKey).then((l) => setRuns([...l.open, ...l.completed]), () => setRuns([]));
  }, [api, projectKey]);
  useEffect(() => {
    setError('');
    api.comparisonReport(projectKey, picked.length ? picked : undefined).then(setR, (e) => setError(e.message));
  }, [api, projectKey, picked]);
  if (error) return <p className="error">{error}</p>;
  if (!r) return <p className="meta">Loading…</p>;
  const rows = only ? r.cases.filter((c) => c.trend === 'regressed' || c.trend === 'changed' || c.trend === 'fixed') : r.cases;
  return (
    <section className="tile wide comparison">
      <div className="form-row">
        <h3>Comparison for cases</h3>
        <span className="spacer" />
        {picked.length > 0 && (
          <button className="link" onClick={() => setPicked([])}>
            Back to the last 5 runs
          </button>
        )}
      </div>
      <div className="run-chips" role="group" aria-label="Runs to compare">
        <span className="meta">Compare:</span>
        {runs.slice(0, 20).map((x) => {
          const on = picked.length ? picked.includes(x.ref) : r.runs.some((y) => y.ref === x.ref);
          return (
            <button
              key={x.ref}
              className={`chip-btn ${on ? 'on' : ''}`}
              aria-pressed={on}
              title={x.name}
              onClick={() => {
                const base = picked.length ? picked : r.runs.map((y) => y.ref);
                setPicked(on ? base.filter((y) => y !== x.ref) : [...base, x.ref].slice(-12));
              }}
            >
              {x.ref.replace(`${projectKey}-`, '')}
            </button>
          );
        })}
      </div>
      <p className="meta">
        {r.totals.regressed} regressed · {r.totals.fixed} fixed · {r.totals.changed} changed across {r.runs.length} runs.{' '}
        <label>
          <input type="checkbox" checked={only} onChange={() => setOnly(!only)} /> Only cases whose result changed
        </label>
      </p>
      <div className="table-scroll">
        <table className="results compare-table">
          <thead>
            <tr>
              <th>Case</th>
              {r.runs.map((x) => (
                <th key={x.ref} className="run-col">
                  <button className="link mono" onClick={() => onOpenRun(x.ref)}>
                    {x.ref}
                  </button>
                  <div className="meta">{x.name}</div>
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.ref} className={`trend-${c.trend}`}>
                <td>
                  <span className="mono">{c.ref}</span> {c.title}
                  <div className="meta">{c.feature || '(No section)'}</div>
                </td>
                {r.runs.map((x) => {
                  const res = c.results[x.ref];
                  return (
                    <td key={x.ref} className="run-col">
                      {res ? <StatusPill status={res.status} custom={res.custom} /> : <span className="meta">—</span>}
                    </td>
                  );
                })}
                <td>{TREND[c.trend] && <span className={`trend ${c.trend}`}>{TREND[c.trend]}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="meta">{only ? 'No case changed result across these runs.' : 'These runs have no tests.'}</p>}
    </section>
  );
}

const LABELS: Record<string, string> = {
  draft: tr('Draft'), review: tr('In review'), approved: tr('Approved'), deprecated: tr('Deprecated'),
  ...Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [k, v.label])),
};
const label = (v: string) => LABELS[v] ?? v.charAt(0).toUpperCase() + v.slice(1);

function Bars({ title, rows, colors }: { title: string; rows: { value: string; count: number }[]; colors?: boolean }) {
  const total = rows.reduce((n, r) => n + r.count, 0) || 1;
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <section className="tile dist">
      <h4>{title}</h4>
      <table className="dist-table">
        <tbody>
          {rows.map((r) => (
            <tr key={r.value}>
              <td className="dist-label">{label(r.value)}</td>
              <td className="dist-bar">
                <div style={{ width: `${(r.count / max) * 100}%`, background: colors ? STATUS[r.value as ResultStatus]?.color : undefined }} />
              </td>
              <td className="num">{r.count}</td>
              <td className="num meta">{Math.round((r.count / total) * 100)}%</td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td className="meta">Nothing yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

function Distribution({ api, projectKey }: Nav) {
  const [d, setD] = useState<DistributionReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.distributionReport(projectKey).then(setD, (e) => setError(e.message));
  }, [api, projectKey]);
  if (error) return <p className="error">{error}</p>;
  if (!d) return <p className="meta">Loading…</p>;
  return (
    <div className="dist-grid">
      <Bars title="Latest result" rows={d.cases.latest} colors />
      <Bars title="Type" rows={d.cases.type} />
      <Bars title="Priority" rows={d.cases.priority} />
      <Bars title="Review status" rows={d.cases.status} />
      <Bars title="Section" rows={d.cases.section} />
      <Bars title="Manual or automated" rows={d.cases.automated} />
      <Bars title="Tests in open runs by tester" rows={d.results.assignee} />
      {d.results.custom.length > 0 && <Bars title="Project result statuses" rows={d.results.custom} />}
    </div>
  );
}

function Activity({ api, projectKey }: Nav) {
  const [days, setDays] = useState(14);
  const [a, setA] = useState<ActivityReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.activityReport(projectKey, days).then(setA, (e) => setError(e.message));
  }, [api, projectKey, days]);
  if (error) return <p className="error">{error}</p>;
  if (!a) return <p className="meta">Loading…</p>;
  const max = Math.max(1, ...a.perDay.map((d) => d.created + d.changed + d.results));
  return (
    <div className="tm-cols activity-report">
      <div>
        <section className="tile">
          <div className="form-row">
            <h3>Per day</h3>
            <span className="spacer" />
            <select value={days} aria-label="Period" onChange={(e) => setDays(Number(e.target.value))}>
              {[7, 14, 30, 90].map((n) => (
                <option key={n} value={n}>
                  Last {n} days
                </option>
              ))}
            </select>
          </div>
          <div className="activity-chart" role="img" aria-label="Cases written, cases changed and results recorded per day">
            {a.perDay.map((d) => (
              <div key={d.day} className="activity-col" title={`${d.day}: ${d.created} written, ${d.changed} changed, ${d.results} results (${d.failed} failed)`}>
                <div className="stack">
                  <div style={{ height: `${(d.results / max) * 100}%`, background: STATUS.passed.color }} />
                  <div style={{ height: `${(d.changed / max) * 100}%`, background: '#7e8ca0' }} />
                  <div style={{ height: `${(d.created / max) * 100}%`, background: '#2f6fb3' }} />
                </div>
                <span className="meta">{new Date(`${d.day}T00:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric' })}</span>
              </div>
            ))}
          </div>
          <p className="meta legend-line">
            <i style={{ background: '#2f6fb3' }} /> Cases written <i style={{ background: '#7e8ca0' }} /> Cases changed{' '}
            <i style={{ background: STATUS.passed.color }} /> Results recorded
          </p>
        </section>
        <section className="tile">
          <h3>Who did what</h3>
          <table className="results">
            <thead>
              <tr>
                <th>Person</th>
                <th className="num">Cases written</th>
                <th className="num">Cases changed</th>
                <th className="num">Results</th>
                <th className="num">Passed</th>
                <th className="num">Failed</th>
              </tr>
            </thead>
            <tbody>
              {a.people.map((p) => (
                <tr key={p.actor}>
                  <td>{p.actor}</td>
                  <td className="num">{p.created}</td>
                  <td className="num">{p.changed}</td>
                  <td className="num">{p.results}</td>
                  <td className="num">{p.passed}</td>
                  <td className="num">{p.failed}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!a.people.length && <p className="meta">No activity in this period.</p>}
        </section>
      </div>
      <div>
        <section className="tile">
          <h3>Recent case changes</h3>
          <ul className="tm-list">
            {a.cases.slice(0, 20).map((c, i) => (
              <li key={i}>
                <span className="mono">{c.ref}</span> {c.title}
                <div className="meta">
                  {c.action} by {c.by} · {new Date(c.at).toLocaleString(locale)}
                </div>
              </li>
            ))}
          </ul>
          {!a.cases.length && <p className="meta">No case changes in this period.</p>}
        </section>
      </div>
    </div>
  );
}

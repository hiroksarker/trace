import { locale, tr } from './i18n';
import { useEffect, useState } from 'react';
import type { Api, Member, Milestone, RunRow, TestOverview as Overview, TestReports, TodoList } from './api';
import { Icon } from './icons';
import { MilestonePage } from './test-insights/MilestonePage';
import { STATUS, StatusBar, StatusPill } from './TestRun';

/**
 * The test management side of Trace, laid out as TestRail is: Overview,
 * Todo, Milestones, Test Runs & Results, Test Cases and Reports. Tickets stay
 * on the work side; tests link to them.
 */

type Nav = { api: Api; projectKey: string; onOpen: (ref: string) => void; onOpenRun: (run: string) => void };

const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
const when = (d: string) => new Date(d).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function RunTable({ runs, onOpenRun, empty }: { runs: RunRow[]; onOpenRun: (run: string) => void; empty: string }) {
  if (!runs.length) return <p className="meta">{empty}</p>;
  return (
    <table className="results tm-runs">
      <tbody>
        {runs.map((r) => (
          <tr key={r.ref} onClick={() => onOpenRun(r.ref)}>
            <td>
              <button className="link" onClick={() => onOpenRun(r.ref)}>
                {r.name}
              </button>
              <div className="meta">
                <span className="mono">{r.ref}</span>
                {r.milestone ? ` · ${r.milestone}` : ''} · {r.source === 'manual' ? 'manual' : r.source} · {r.total - r.untested} of {r.total} tested
              </div>
            </td>
            <td className="bar-cell">
              <StatusBar c={r} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Results recorded per day, stacked by status, as TestRail's project chart. */
function Activity({ days }: { days: Overview['activity'] }) {
  const order = ['passed', 'blocked', 'retest', 'failed'] as const;
  const max = Math.max(1, ...days.map((d) => order.reduce((n, s) => n + d[s], 0)));
  return (
    <div className="activity">
      <div className="activity-bars">
        {days.map((d) => {
          const n = order.reduce((t, s) => t + d[s], 0);
          return (
            <div key={d.day} className="activity-day" title={`${day(d.day)}: ${order.map((s) => `${d[s]} ${s}`).join(', ')}`}>
              <div className="stack" style={{ height: `${(n / max) * 100}%` }}>
                {order.map((s) => (d[s] ? <div key={s} style={{ flex: d[s], background: STATUS[s].color }} /> : null))}
              </div>
            </div>
          );
        })}
      </div>
      <div className="activity-axis meta">
        <span>{days[0] && day(days[0].day)}</span>
        <span>Today</span>
      </div>
      <div className="legend-inline">
        {order.map((s) => (
          <span key={s}>
            <i style={{ background: STATUS[s].color }} /> {STATUS[s].label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function TestOverview({ api, projectKey, onOpenRun, onView }: Nav & { onView: (v: 'runs' | 'milestones' | 'cases') => void }) {
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.testOverview(projectKey).then(setO, (e) => setError(e.message));
  }, [api, projectKey]);
  if (error) return <p className="error">{error}</p>;
  if (!o) return <p className="meta">Loading…</p>;
  const t = o.totals;
  return (
    <div className="tm-page">
      <section className="tile tm-head">
        <div className="tm-chart">
          <h3>Results in the last 14 days</h3>
          <Activity days={o.activity} />
        </div>
        <div className="tm-totals">
          <button className="tm-total" onClick={() => onView('cases')}>
            <b>{t.cases}</b>
            <span>test cases</span>
            <span className="meta">{t.automated} automated · {t.features} features</span>
          </button>
          <button className="tm-total" onClick={() => onView('runs')}>
            <b>{t.open_runs}</b>
            <span>open runs</span>
            <span className="meta">{t.completed_runs} completed</span>
          </button>
          <button className="tm-total" onClick={() => onView('milestones')}>
            <b>{o.milestones.length}</b>
            <span>open milestones</span>
          </button>
        </div>
      </section>
      <div className="tm-cols">
        <div>
          <section className="tile">
            <h3>
              <Icon name="readiness" /> Milestones
            </h3>
            {o.milestones.map((m) => (
              <div key={m.id} className="tm-milestone">
                <div>
                  <b>{m.name}</b>
                  <div className="meta">
                    {m.target_date ? `Due ${new Date(m.target_date).toLocaleDateString(locale)}` : 'No due date'} · {m.openRuns} open,{' '}
                    {m.completedRuns} completed runs
                  </div>
                </div>
                <StatusBar c={m} />
              </div>
            ))}
            {!o.milestones.length && <p className="meta">No open milestones.</p>}
          </section>
          <section className="tile">
            <h3>
              <Icon name="runs" /> Open test runs
            </h3>
            <RunTable runs={o.openRuns} onOpenRun={onOpenRun} empty="No open runs." />
            <h4 className="meta">Recently completed</h4>
            <RunTable runs={o.completedRuns} onOpenRun={onOpenRun} empty="None yet." />
          </section>
        </div>
        <section className="tile tm-recent">
          <h3>Activity</h3>
          <ul>
            {o.recent.map((r, i) => (
              <li key={i}>
                <StatusPill status={r.status} />
                <div>
                  <button className="link" onClick={() => onOpenRun(r.runRef)}>
                    <span className="mono">{r.caseRef}</span> {r.title}
                  </button>
                  <div className="meta">
                    {r.runName} · {r.by}
                  </div>
                </div>
                <time className="meta" dateTime={r.at}>{when(r.at)}</time>
              </li>
            ))}
          </ul>
          {!o.recent.length && <p className="meta">No results yet.</p>}
        </section>
      </div>
    </div>
  );
}

/** TestRail's Todo: tests assigned to a person in open runs that still need a result. */
export function Todo({ api, projectKey, onOpenRun }: Nav) {
  const [members, setMembers] = useState<Member[]>([]);
  const [user, setUser] = useState('');
  const [t, setT] = useState<TodoList | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.members().then(setMembers, () => setMembers([]));
  }, [api]);
  useEffect(() => {
    api.todo(projectKey, user || undefined).then(setT, (e) => setError(e.message));
  }, [api, projectKey, user]);
  if (error) return <p className="error">{error}</p>;
  if (!t) return <p className="meta">Loading…</p>;
  const runs = new Map<string, TodoList['tests']>();
  for (const x of t.tests) runs.set(x.runRef, [...(runs.get(x.runRef) ?? []), x]);
  const who = members.find((m) => m.id === t.userId);
  return (
    <div className="tm-page tm-cols todo">
      <section className="tile">
        <div className="tm-title">
          <h3>Todo for</h3>
          <select value={t.userId} onChange={(e) => setUser(e.target.value)} aria-label="Whose todo list">
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name || m.email}
              </option>
            ))}
          </select>
        </div>
        {[...runs].map(([run, tests]) => (
          <div key={run} className="case-group">
            <h4>
              <Icon name="runs" />
              <button className="link" onClick={() => onOpenRun(run)}>
                {tests[0].runName}
              </button>
              <span className="count">{tests.length}</span>
            </h4>
            <table className="results compact">
              <tbody>
                {tests.map((x) => (
                  <tr key={x.caseRef} onClick={() => onOpenRun(run)}>
                    <td className="mono id">{x.caseRef}</td>
                    <td>
                      {x.title}
                      <div className="meta">{x.feature || tr('(No feature)')}</div>
                    </td>
                    <td className="status-cell">
                      <StatusPill status={x.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {!t.tests.length && (
          <p className="meta">
            Nothing to test for {who?.name || 'this person'}. Assign tests from a run with "Assign untested to…".
          </p>
        )}
      </section>
      <section className="tile">
        <h3>By person</h3>
        <table className="results compact">
          <tbody>
            {t.people.map((p) => (
              <tr key={p.id} className={p.id === t.userId ? 'selected' : ''} onClick={() => setUser(p.id)}>
                <td>{p.name || p.email}</td>
                <td className="num">{p.untested} untested</td>
                <td className="num">{p.retest} retest</td>
              </tr>
            ))}
            <tr>
              <td className="meta">Unassigned</td>
              <td className="num meta" colSpan={2}>
                {t.unassigned}
              </td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>
  );
}

/** TestRail milestones: releases with the runs that test them and their combined progress. */
export function Milestones({ api, projectKey, onOpen, onOpenRun }: Nav) {
  const [one, setOne] = useState('');
  const [list, setList] = useState<Milestone[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [due, setDue] = useState('');
  const [error, setError] = useState('');
  const load = () => api.milestones(projectKey).then(setList, (e) => setError(e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, projectKey]);
  if (one) return <MilestonePage key={one} api={api} projectKey={projectKey} id={one} onOpen={onOpen} onOpenRun={onOpenRun} onBack={() => (setOne(''), load())} />;
  if (!list) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;
  const open = list.filter((m) => m.status !== 'released');
  const done = list.filter((m) => m.status === 'released');
  const block = (m: Milestone) => (
    <section key={m.id} className="tile tm-ms">
      <div className="tm-ms-head">
        <div>
          <h3><button className="link" title="Its runs together, tickets, progress and report" onClick={() => setOne(m.id)}>{m.name}</button></h3>
          <div className="meta">
            {m.target_date ? `Due ${new Date(m.target_date).toLocaleDateString(locale)}` : 'No due date'}
            {m.status === 'released' ? ' · released' : ''} · {m.total - m.untested} of {m.total} tests done
          </div>
        </div>
        <StatusBar c={m} wide />
      </div>
      <RunTable runs={m.runs} onOpenRun={onOpenRun} empty="No runs for this milestone yet. Pick it when you add a test run." />
    </section>
  );
  return (
    <div className="tm-page">
      <div className="runs-bar">
        <span className="meta">Milestones are your releases. Add a test run to a milestone to track it here.</span>
        <span className="spacer" />
        <button className="primary" onClick={() => setAdding(!adding)}>
          + Add milestone
        </button>
      </div>
      {adding && (
        <form
          className="tile add-run"
          onSubmit={async (e) => {
            e.preventDefault();
            setError('');
            try {
              await api.createMilestone(projectKey, name.trim(), due || undefined);
              setAdding(false);
              setName('');
              setDue('');
              load();
            } catch (err) {
              setError((err as Error).message);
            }
          }}
        >
          <div className="row">
            <label>
              Name
              <input value={name} required placeholder="2.1" onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              Due
              <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
            </label>
          </div>
          {error && <p className="error">{error}</p>}
          <div className="actions">
            <button className="primary" disabled={!name.trim()}>
              Add milestone
            </button>
            <button type="button" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <h4 className="tm-sub">Open</h4>
      {open.map(block)}
      {!open.length && <p className="meta">No open milestones.</p>}
      {done.length > 0 && <h4 className="tm-sub">Completed</h4>}
      {done.map(block)}
    </div>
  );
}

/** Reports: status by feature, ticket coverage, defects found while testing, and the last runs. */
export function ReportsOverview({ api, projectKey, onOpen, onOpenRun }: Nav) {
  const [r, setR] = useState<TestReports | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.testReports(projectKey).then(setR, (e) => setError(e.message));
  }, [api, projectKey]);
  if (error) return <p className="error">{error}</p>;
  if (!r) return <p className="meta">Loading…</p>;
  const pct = r.coverage.items ? Math.round((r.coverage.tested / r.coverage.items) * 100) : 0;
  return (
    <div className="tm-page tm-cols reports">
      <div>
        <section className="tile">
          <h3>Status by feature</h3>
          <p className="meta">The latest result of every case, from manual runs and pipelines.</p>
          <table className="results tm-report">
            <thead>
              <tr>
                <th>Feature</th>
                <th className="num">Cases</th>
                <th className="num">Passed</th>
                <th className="num">Failed</th>
                <th className="num">Blocked</th>
                <th className="num">Untested</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {r.byFeature.map((f) => (
                <tr key={f.feature}>
                  <td>
                    <Icon name="folder" /> {f.feature || tr('(No feature)')}
                  </td>
                  <td className="num">{f.total}</td>
                  <td className="num">{f.passed}</td>
                  <td className="num">{f.failed}</td>
                  <td className="num">{f.blocked}</td>
                  <td className="num">{f.untested}</td>
                  <td className="bar-cell">
                    <StatusBar c={f} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="tile">
          <h3>Traceability</h3>
          <p className="meta">Each story or epic, the tests linked to it with their latest result, and the bugs those tests found.</p>
          <table className="results tm-trace">
            <thead>
              <tr>
                <th>Ticket</th>
                <th>Tests</th>
                <th>Bugs</th>
              </tr>
            </thead>
            <tbody>
              {r.traceability.map((t) => (
                <tr key={t.ref}>
                  <td>
                    <button className="link mono" onClick={() => onOpen(t.ref)}>
                      {t.ref}
                    </button>{' '}
                    {t.title}
                    <div className="meta">
                      {tr(t.type)} · {tr(t.status.replace('_', ' '))}
                    </div>
                  </td>
                  <td>
                    {t.tests.map((x) => (
                      <div key={x.ref} className="trace-test" title={x.title}>
                        <StatusPill status={x.status} /> <span className="mono">{x.ref}</span> {x.title}
                      </div>
                    ))}
                  </td>
                  <td>
                    {t.bugs.map((b) => (
                      <div key={b.ref}>
                        <button className="link mono" onClick={() => onOpen(b.ref)}>
                          {b.ref}
                        </button>{' '}
                        <span className="meta">{tr(b.status.replace('_', ' '))}</span>
                      </div>
                    ))}
                    {!t.bugs.length && <span className="meta">None</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!r.traceability.length && <p className="meta">No tests are linked to tickets yet.</p>}
        </section>
        <section className="tile">
          <h3>Last runs</h3>
          <RunTable runs={[...r.runs].reverse()} onOpenRun={onOpenRun} empty="No runs yet." />
        </section>
      </div>
      <div>
        <section className="tile">
          <h3>Ticket coverage</h3>
          <div className="tm-coverage">
            <b>{pct}%</b>
            <span className="meta">
              {r.coverage.tested} of {r.coverage.items} stories, epics and tasks have tests
            </span>
          </div>
          {r.coverage.untested.length > 0 && <h4 className="meta">Without tests</h4>}
          <ul className="tm-list">
            {r.coverage.untested.map((i) => (
              <li key={i.ref}>
                <button className="link mono" onClick={() => onOpen(i.ref)}>
                  {i.ref}
                </button>{' '}
                {i.title} <span className="meta">{tr(i.type)}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="tile">
          <h3>Defects found by testing</h3>
          <ul className="tm-list">
            {r.defects.map((d) => (
              <li key={d.ref}>
                <button className="link mono" onClick={() => onOpen(d.ref)}>
                  {d.ref}
                </button>{' '}
                {d.title}
                <div className="meta">
                  {d.severity ?? ''} · {tr(d.status.replace('_', ' '))} · from <span className="mono">{d.caseRef}</span> in{' '}
                  <button className="link mono" onClick={() => onOpenRun(d.runRef)}>
                    {d.runRef}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {!r.defects.length && <p className="meta">No bugs filed from test results yet.</p>}
        </section>
      </div>
    </div>
  );
}

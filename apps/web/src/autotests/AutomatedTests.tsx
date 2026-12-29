import { locale, tr } from '../i18n';
import { useEffect, useState } from 'react';
import type { Api, AutomationOverview } from '../api';
import { Icon } from '../icons';
import { STATUS } from '../TestRun';
import { ConnectRunner } from './ConnectRunner';
import { cadence, errorOf, outcome, when } from './shared';

type View = (view: string, params?: Record<string, string>) => void;

/** How the automated tests are doing, and what waits for a person. */
export function AutomatedTests({ api, projectKey, onOpenRun, onView }: { api: Api; projectKey: string; onOpenRun: (ref: string) => void; onView: View }) {
  const [o, setO] = useState<AutomationOverview | null>(null);
  const [error, setError] = useState('');
  const [connecting, setConnecting] = useState(false);
  useEffect(() => {
    let gone = false;
    const load = () => api.testAutomation(projectKey).then((x) => !gone && (setO(x), setError('')), (e) => !gone && setError(errorOf(e)));
    void load();
    const timer = setInterval(() => document.visibilityState === 'visible' && void load(), connecting ? 3000 : 15_000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [api, projectKey, connecting]);
  if (!o) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;

  const finished = o.runs.filter((r) => outcome(r) !== 'waiting');
  const results = finished.reduce((n, r) => n + r.total, 0);
  const passed = finished.reduce((n, r) => n + r.passed, 0);
  const awake = o.runners.some((r) => r.awake);
  return (
    <div className="tm-page autotests">
      {connecting ? <ConnectRunner api={api} awake={o.runners.filter((r) => r.awake).map((r) => r.name)} onClose={() => setConnecting(false)} />
        : !awake && <NoRunner waiting={o.queue.queued} known={o.runners[0]?.seenAt} onConnect={() => setConnecting(true)} />}
      {awake && o.queue.outdated > 0 && (
        <p className="auto-banner"><Icon name="warn" /> <span>{o.queue.outdated} test{o.queue.outdated === 1 ? '' : 's'} need a newer runner than the one connected. Update the runner to run API steps and variables.</span></p>
      )}
      {!o.runs.length || !o.suites ? <Start o={o} onView={onView} /> : null}
      <section className="tile">
        <div className="auto-stats">
          <div className="auto-stat">
            <b>{results ? `${Math.round((passed / results) * 100)}%` : '—'}</b>
            <span>of tests passed in 30 days</span>
          </div>
          <button className="auto-stat" onClick={() => onView('suites')}><b>{o.suites}</b><span>test suites</span></button>
          <button className="auto-stat" onClick={() => onView('explore')}><b>{o.drafts}</b><span>drafted tests to decide on</span></button>
          <button className="auto-stat" onClick={() => onView('heals')}><b>{o.heals}</b><span>healed steps to check</span></button>
          <button className="auto-stat" onClick={() => onView('pictures')}><b>{o.pictures}</b><span>visual changes to check</span></button>
        </div>
      </section>
      <div className="tm-cols">
        <div>
          <section className="tile">
            <h3>Runs in the last 30 days</h3>
            {o.runs.length ? <Trend runs={o.runs} onOpenRun={onOpenRun} /> : <p className="meta">Runs of your suites will show here.</p>}
            {o.runs.length > 0 && (
              <table className="results auto-runs">
                <thead><tr><th>Run</th><th>Started</th><th>Result</th></tr></thead>
                <tbody>
                  {o.runs.slice(0, 8).map((r) => (
                    <tr key={r.ref}>
                      <td>
                        <button className="link" onClick={() => onOpenRun(r.ref)}><span className="mono">{r.ref}</span> {r.name}</button>
                        {r.scheduled && <span className="badge" title="Started by a schedule">Scheduled</span>}
                      </td>
                      <td className="meta">{when(r.at)}</td>
                      <td><Result r={r} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
        <div>
          <section className="tile">
            <h3>Next up</h3>
            {o.next.map((s) => (
              <button key={s.id} className="auto-next" onClick={() => onView('testschedules')}>
                <b>{s.suite}</b>
                <span className="meta">{cadence(s)} ({s.timezone})</span>
                <span className="meta">Next: {when(s.nextRunAt!)}</span>
              </button>
            ))}
            {!o.next.length && <p className="meta">Nothing is scheduled. <button className="link" onClick={() => onView('testschedules')}>Add a schedule</button></p>}
            {o.paused > 0 && <p className="auto-paused"><Icon name="warn" /> <button className="link" onClick={() => onView('testschedules')}>{o.paused} schedule{o.paused === 1 ? '' : 's'} paused by Trace</button></p>}
          </section>
          <section className="tile">
            <h3>Flaky tests</h3>
            {o.flaky.map((f) => (
              <div key={f.ref} className="auto-flaky">
                <span><span className="mono">{f.ref}</span> {f.title}</span>
                <span className="run-marks" role="img" aria-label={tr(`Changed between pass and fail ${f.flips} times`)}>
                  {[...f.history].reverse().map((h, i) => <span key={i} className={`run-mark ${h}`} />)}
                </span>
              </div>
            ))}
            {!o.flaky.length && <p className="meta">None. A test that keeps changing between pass and fail shows here.</p>}
          </section>
          {o.runners.length > 0 && (
            <section className="tile">
              <h3>Runners</h3>
              {o.runners.map((r) => (
                <div key={r.name} className="auto-runner">
                  <span className={`auto-dot ${r.awake ? 'on' : ''}`} /> <b>{r.name}</b>
                  <span className="meta">{r.awake ? 'Ready' : tr(`Last seen ${when(r.seenAt)}`)}</span>
                </div>
              ))}
              {!connecting && <button className="link" onClick={() => { setConnecting(true); window.scrollTo({ top: 0 }); }}>Connect another</button>}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function Result({ r }: { r: AutomationOverview['runs'][number] }) {
  const o = outcome(r);
  const text = {
    passed: tr('Passed'), failed: tr(`${r.failed} failed`), blocked: tr(`${r.blocked} blocked`), waiting: tr(`${r.untested} waiting`),
  }[o];
  return <span className={`auto-result ${o}`}><i /> {text} <span className="meta">{r.passed}/{r.total}</span></span>;
}

/** One bar for each run, as tall as it has tests, split by result. */
function Trend({ runs, onOpenRun }: { runs: AutomationOverview['runs']; onOpenRun: (ref: string) => void }) {
  const shown = [...runs].reverse().slice(-40);
  const max = Math.max(...shown.map((r) => r.total), 1);
  const order = ['passed', 'untested', 'blocked', 'failed'] as const;
  const used = order.filter((s) => shown.some((r) => r[s]));
  return (
    <div className="auto-trend">
      <div className="auto-bars">
        {shown.map((r) => (
          <button
            key={r.ref} onClick={() => onOpenRun(r.ref)} aria-label={tr(`${r.ref}: ${r.passed} of ${r.total} passed`)}
            title={`${r.ref} ${r.name}\n${when(r.at)}\n${order.filter((s) => r[s]).map((s) => `${r[s]} ${STATUS[s].label.toLowerCase()}`).join(', ')}`}
          >
            <span style={{ height: `${Math.max(6, (r.total / max) * 100)}%` }}>
              {[...order].reverse().map((s) => (r[s] ? <i key={s} style={{ flex: r[s], background: STATUS[s].color }} /> : null))}
            </span>
          </button>
        ))}
      </div>
      <div className="activity-axis meta">
        <span>{shown.length} run{shown.length === 1 ? '' : 's'} since {new Date(shown[0].at).toLocaleDateString(locale, { month: 'short', day: 'numeric' })}, the latest on the right</span>
      </div>
      <div className="legend-inline">
        {used.map((s) => <span key={s}><i style={{ background: STATUS[s].color }} /> {STATUS[s].label}</span>)}
      </div>
    </div>
  );
}

function NoRunner({ waiting, known, onConnect }: { waiting: number; known?: string; onConnect: () => void }) {
  return (
    <div className="auto-banner">
      <Icon name="warn" />
      <div>
        <b>{waiting ? tr(`${waiting} test${waiting === 1 ? '' : 's'} waiting for a runner`) : known ? 'No runner is connected right now' : 'Connect a runner to run tests'}</b>
        <p>
          A runner opens the browser and follows the steps. The Mac app starts its own when there is something to run.
        </p>
        <button className="primary" onClick={onConnect}>Connect a runner</button>
      </div>
    </div>
  );
}

/** The way in, for a project that has nothing automated yet. */
function Start({ o, onView }: { o: AutomationOverview; onView: View }) {
  const steps: [boolean, string, string, string][] = [
    [o.environments > 0, tr('Add an environment'), tr('Where your app runs, and the account tests sign in with.'), 'environments'],
    [o.drafts > 0 || o.suites > 0, tr('Explore your app'), tr('A runner walks through it and drafts tests for you to accept.'), 'explore'],
    [o.suites > 0, tr('Make a suite'), tr('Group tests, such as Smoke or Regression, and run them together.'), 'suites'],
    [o.next.length > 0, tr('Set a schedule'), tr('Run it every hour, night or week.'), 'testschedules'],
  ];
  return (
    <section className="tile">
      <h3>Get started</h3>
      <ol className="auto-start">
        {steps.map(([done, title, about, view]) => (
          <li key={view} className={done ? 'done' : ''}>
            <button onClick={() => onView(view)}>
              <span className="auto-tick">{done && <Icon name="check" />}</span>
              <b>{title}</b>
              <span className="meta">{about}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

import { useCallback, useEffect, useState } from 'react';
import type { Api, ScheduleBody, SuiteSchedule, TestSuite } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { cadence, dayName, errorOf, LastRun, RunMarks, when } from './shared';

const here = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const zones = (): string[] => {
  const all = Intl.supportedValuesOf?.('timeZone') ?? [];
  return [...new Set([here, 'UTC', ...all])];
};
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/** When suites run by themselves. */
export function Schedules({ api, projectKey, canManage, forSuite, onOpenRun, onView }: {
  api: Api; projectKey: string; canManage: boolean; forSuite?: string; onOpenRun: (ref: string) => void; onView: (view: string) => void;
}) {
  const [list, setList] = useState<SuiteSchedule[] | null>(null);
  const [suites, setSuites] = useState<TestSuite[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(() => api.suiteSchedules(projectKey).then(setList, (e) => setError(errorOf(e))), [api, projectKey]);
  useEffect(() => void load(), [load]);
  useEffect(() => void api.suites(projectKey).then(setSuites, (e) => setError(errorOf(e))), [api, projectKey]);
  // Coming from a suite that has none yet, the form is what they came for.
  useEffect(() => {
    if (forSuite && canManage && list && suites && !list.some((s) => s.suiteId === forSuite)) setEditing((e) => e ?? 'new');
  }, [forSuite, canManage, list, suites]);
  if (!list || !suites) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;
  const act = (p: Promise<unknown>) => p.then(() => (setError(''), setRemoving(''), load()), (e) => setError(errorOf(e)));
  const saved = () => (setEditing(null), void load());
  return (
    <div className="tm-page autotests">
      <div className="auto-bar">
        <p className="meta">Run suites by themselves and hear about it: results go to your chat apps and automation rules like any other run.</p>
        {canManage && list.length > 0 && <button className="primary" onClick={() => setEditing('new')}><Icon name="plus" /> Add schedule</button>}
      </div>
      {error && <p className="error">{error}</p>}
      {editing === 'new' && <Form api={api} projectKey={projectKey} suites={suites} forSuite={forSuite} onSaved={saved} onCancel={() => setEditing(null)} />}
      {!list.length && editing !== 'new' && (
        <div className="empty-state">
          <h3>Nothing is scheduled yet</h3>
          <p className="meta">{suites.length ? 'Run a suite every hour, night or week, and find out before your users do.' : 'Make a suite first, then choose when it runs.'}</p>
          {canManage && (suites.length ? <button className="primary" onClick={() => setEditing('new')}>Add schedule</button> : <button className="primary" onClick={() => onView('suites')}>Make a suite</button>)}
        </div>
      )}
      {list.map((s) =>
        editing === s.id ? <Form key={s.id} api={api} projectKey={projectKey} suites={suites} old={s} onSaved={saved} onCancel={() => setEditing(null)} /> : (
          <section key={s.id} className={`tile ${s.enabled ? '' : 'auto-off'}`}>
            <div className="auto-head">
              <input
                type="checkbox" className="switch-input" checked={s.enabled} disabled={!canManage} aria-label={tr(`Run ${s.suite} on this schedule`)}
                onChange={(e) => void act(api.switchSuiteSchedule(projectKey, s.id, e.target.checked))}
              />
              <div>
                <h3>{s.suite}</h3>
                <span>{cadence(s)} <span className="meta">({s.timezone})</span></span>
              </div>
              <div className="auto-last">
                <RunMarks runs={s.runs} onOpenRun={onOpenRun} />
                <span className="meta">
                  {s.runs[0] && <><LastRun run={s.runs[0]} onOpenRun={onOpenRun} /> · </>}
                  {s.nextRunAt ? <>Next: {when(s.nextRunAt)}</> : 'Paused'}
                </span>
              </div>
              {canManage && (
                <span className="auto-actions">
                  <button onClick={() => setEditing(s.id)}><Icon name="edit" /> Edit</button>
                  <button className="danger-link" onClick={() => setRemoving(s.id)}>Delete</button>
                </span>
              )}
            </div>
            {(s.pausedWhy || s.note) && <p className="auto-paused"><Icon name="warn" /> {s.pausedWhy ?? s.note}</p>}
            {removing === s.id && (
              <div className="tk-confirm" role="alertdialog" aria-label="Delete this schedule?">
                <span>Delete this schedule? The suite and past results stay.</span>
                <button className="danger" onClick={() => void act(api.deleteSuiteSchedule(projectKey, s.id))}>Delete</button>
                <button className="ghost" onClick={() => setRemoving('')}>Keep it</button>
              </div>
            )}
          </section>
        ),
      )}
    </div>
  );
}

function Form({ api, projectKey, suites, old, forSuite, onSaved, onCancel }: {
  api: Api; projectKey: string; suites: TestSuite[]; old?: SuiteSchedule; forSuite?: string; onSaved: () => void; onCancel: () => void;
}) {
  const [f, setF] = useState<ScheduleBody>(() =>
    old
      ? { suiteId: old.suiteId, every: old.every, step: old.step, atTime: old.atTime, weekdays: old.weekdays, monthDay: old.monthDay, timezone: old.timezone, startsOn: old.startsOn, endsOn: old.endsOn }
      : { suiteId: forSuite || suites[0]?.id || '', every: 'day', step: 1, atTime: '02:00', weekdays: [1, 2, 3, 4, 5], monthDay: 1, timezone: here, startsOn: today(), endsOn: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<ScheduleBody>) => setF({ ...f, ...patch });
  const most = { hour: 24, day: 31, week: 1, month: 12 }[f.every];
  return (
    <form
      className="tile case-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          await api.saveSuiteSchedule(projectKey, { ...f, step: Math.min(f.step, most) }, old?.id);
          onSaved();
        } catch (err) {
          setError(errorOf(err));
          setBusy(false);
        }
      }}
    >
      <h3>{old ? 'Edit schedule' : 'Add schedule'}</h3>
      <div className="auto-fields">
        <label className="wide">
          Suite
          <select value={f.suiteId} required onChange={(e) => set({ suiteId: e.target.value })}>
            {suites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label>
          Repeat
          <select value={f.every} onChange={(e) => set({ every: e.target.value as ScheduleBody['every'], step: 1 })}>
            <option value="hour">Hourly</option>
            <option value="day">Daily</option>
            <option value="week">Weekly</option>
            <option value="month">Monthly</option>
          </select>
        </label>
        {f.every !== 'week' && (
          <label>
            {f.every === 'hour' ? 'Every how many hours' : f.every === 'day' ? 'Every how many days' : 'Every how many months'}
            <input type="number" min={1} max={most} required value={f.step || ''} onChange={(e) => set({ step: Number(e.target.value) })} />
          </label>
        )}
        {f.every === 'week' && (
          <fieldset className="auto-days">
            <legend>On</legend>
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <label key={d} title={dayName(d)}>
                <input type="checkbox" checked={f.weekdays.includes(d)} onChange={(e) => set({ weekdays: e.target.checked ? [...f.weekdays, d] : f.weekdays.filter((x) => x !== d) })} />
                <span>{dayName(d, 'short')}</span>
              </label>
            ))}
          </fieldset>
        )}
        {f.every === 'month' && (
          <label>
            Day of the month
            <select value={f.monthDay} onChange={(e) => set({ monthDay: Number(e.target.value) })}>
              {Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
              <option value={0}>Last day</option>
            </select>
          </label>
        )}
        <label>{f.every === 'hour' ? 'Counted from' : 'At'}<input type="time" required value={f.atTime} onChange={(e) => set({ atTime: e.target.value })} /></label>
        <label>
          Time zone
          <select value={f.timezone} onChange={(e) => set({ timezone: e.target.value })}>
            {[...new Set([f.timezone, ...zones()])].map((z) => <option key={z}>{z}</option>)}
          </select>
        </label>
        <label>First day<input type="date" required value={f.startsOn} onChange={(e) => set({ startsOn: e.target.value })} /></label>
        <label>Last day (optional)<input type="date" min={f.startsOn} value={f.endsOn ?? ''} onChange={(e) => set({ endsOn: e.target.value || null })} /></label>
      </div>
      <p className="meta">Trace pauses a schedule after 10 runs in a row without one passing test, and skips a turn while the run before is still waiting. It runs with your access.</p>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={busy || !f.suiteId || (f.every === 'week' && !f.weekdays.length)}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}

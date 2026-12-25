import { locale } from './i18n';
import { useEffect, useState } from 'react';
import type { Api, FeatureNode, Member, Milestone, RunPlan } from './api';
import { ItemSearch } from './ItemSearch';
import { StatusBar, StatusPie, STATUS } from './TestRun';
import type { ResultStatus } from './api';

type Entry = { name: string; scope: 'all' | 'feature' | 'item'; feature: string; itemRef: string; assignTo: string };
const blank = (name = ''): Entry => ({ name, scope: 'all', feature: '', itemRef: '', assignTo: '' });

/**
 * "Add Test Plan", as in TestRail: a plan name and milestone, then one run per entry, each with
 * its own cases (all, a section, or a story or epic) and tester. Common uses: one run per platform
 * (Web, iOS, Android), per area, or per person.
 */
export function AddTestPlan({
  api, projectKey, onCreated, onCancel,
}: { api: Api; projectKey: string; onCreated: (ref: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [milestone, setMilestone] = useState('');
  const [entries, setEntries] = useState<Entry[]>([blank('Web'), blank('Mobile')]);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [features, setFeatures] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    api.milestones(projectKey).then((m) => setMilestones(m.filter((x) => x.status !== 'released')), () => setMilestones([]));
    api.members().then(setMembers, () => setMembers([]));
    const flat = (n: FeatureNode[]): string[] => n.flatMap((x) => [...(x.path ? [x.path] : []), ...flat(x.children)]);
    api.features(projectKey).then((t) => setFeatures(flat(t)), () => setFeatures([]));
  }, [api, projectKey]);
  const set = (i: number, patch: Partial<Entry>) => setEntries((es) => es.map((e, n) => (n === i ? { ...e, ...patch } : e)));

  return (
    <form
      className="tile add-run add-plan"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          const plan = await api.createPlan(projectKey, {
            name: name.trim(),
            description: description.trim() || undefined,
            ...(milestone ? { releaseId: milestone } : {}),
            runs: entries.map((en) => ({
              name: en.name.trim(),
              scope: en.scope,
              ...(en.scope === 'feature' ? { feature: en.feature } : {}),
              ...(en.scope === 'item' ? { itemRef: en.itemRef } : {}),
              ...(en.assignTo ? { assignTo: en.assignTo } : {}),
            })),
          });
          onCreated(plan.ref);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>Add test plan</h3>
      <p className="meta">A plan starts several runs together and tracks them as one, such as one run per platform or per tester.</p>
      <label>
        Name
        <input value={name} required placeholder="Release 2.0 UAT" onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="row">
        <label>
          Description
          <input value={description} placeholder="Builds 2.0.0-rc1 on staging" onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label>
          Milestone
          <select value={milestone} onChange={(e) => setMilestone(e.target.value)}>
            <option value="">None</option>
            {milestones.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <h4>Runs in this plan</h4>
      <div className="plan-entries">
        {entries.map((en, i) => (
          <div key={i} className="plan-entry">
            <input value={en.name} required placeholder={`Run ${i + 1} name`} aria-label={`Run ${i + 1} name`} onChange={(e) => set(i, { name: e.target.value })} />
            <select value={en.scope} aria-label={`Run ${i + 1} cases`} onChange={(e) => set(i, { scope: e.target.value as Entry['scope'] })}>
              <option value="all">All test cases</option>
              <option value="feature">One section</option>
              <option value="item">A story or epic</option>
            </select>
            {en.scope === 'feature' && (
              <select value={en.feature} required aria-label={`Run ${i + 1} section`} onChange={(e) => set(i, { feature: e.target.value })}>
                <option value="">Pick a section…</option>
                {features.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            )}
            {en.scope === 'item' && (
              <ItemSearch api={api} projectKey={projectKey} value={en.itemRef} required label={`Run ${i + 1} story or epic`} onPick={(r) => set(i, { itemRef: r })} />
            )}
            <select value={en.assignTo} aria-label={`Run ${i + 1} assignee`} onChange={(e) => set(i, { assignTo: e.target.value })}>
              <option value="">Nobody assigned</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name || m.email}
                </option>
              ))}
            </select>
            {entries.length > 1 && (
              <button type="button" className="link" aria-label={`Remove run ${i + 1}`} onClick={() => setEntries((es) => es.filter((_, n) => n !== i))}>
                Remove
              </button>
            )}
          </div>
        ))}
        <button type="button" className="link" onClick={() => setEntries((es) => [...es, blank()])}>
          + Add another run
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button className="primary" disabled={busy || !name.trim() || entries.some((e) => !e.name.trim())}>
          {busy ? 'Adding…' : `Add plan with ${entries.length} run${entries.length === 1 ? '' : 's'}`}
        </button>
      </div>
    </form>
  );
}

/** A plan's page: combined progress, each run in it, and closing or adding to it. */
export function PlanView({
  api, planRef, onOpenRun, onListChanged, canManage = true,
}: { api: Api; planRef: string; onOpenRun: (ref: string) => void; onListChanged: () => void; canManage?: boolean }) {
  const [plan, setPlan] = useState<RunPlan | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [runName, setRunName] = useState('');
  useEffect(() => {
    setPlan(null);
    api.plan(planRef).then(setPlan, (e) => setError(e.message));
  }, [api, planRef]);
  if (!plan) return error ? <p className="error">{error}</p> : null;
  const order: ResultStatus[] = ['passed', 'blocked', 'retest', 'failed', 'untested', 'skipped'];
  const total = plan.total || 1;
  const change = async (fn: () => Promise<RunPlan>) => {
    setError('');
    try {
      setPlan(await fn());
      onListChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="plan-view">
      <div className="run-title">
        <div>
          <h3>
            <span className="mono">{plan.ref}</span> {plan.name}
          </h3>
          <div className="meta">
            Test plan · {plan.runs.length} run{plan.runs.length === 1 ? '' : 's'}
            {plan.milestone ? ` · milestone ${plan.milestone}` : ''} · created {new Date(plan.created_at).toLocaleString(locale)} by {plan.created_by}
            {plan.closed_by ? ` · closed by ${plan.closed_by}` : ''}
          </div>
          {plan.description && <p className="meta">{plan.description}</p>}
        </div>
        <span className="spacer" />
        {canManage && !plan.closed_by && (
          <div className="run-actions">
            <button onClick={() => setAdding(!adding)}>+ Add run</button>
            <button onClick={() => change(() => api.closePlan(plan.ref))}>Close plan</button>
          </div>
        )}
        {plan.closed_by && <span className="badge">Closed</span>}
      </div>
      {adding && (
        <form
          className="edit-run"
          onSubmit={(e) => {
            e.preventDefault();
            change(() => api.addPlanRun(plan.ref, { name: runName.trim(), scope: 'all' })).then(() => {
              setAdding(false);
              setRunName('');
            });
          }}
        >
          <label>
            Run name (takes every test case; rerun or remove tests from it after)
            <input value={runName} required placeholder="Android" onChange={(e) => setRunName(e.target.value)} autoFocus />
          </label>
          <div className="actions">
            <button type="button" onClick={() => setAdding(false)}>
              Cancel
            </button>
            <button className="primary" disabled={!runName.trim()}>
              Add run
            </button>
          </div>
        </form>
      )}
      <div className="run-stats with-pie">
        <StatusPie parts={order.map((s) => ({ value: plan[s], color: STATUS[s].color, label: STATUS[s].label }))} size={112} />
        <div className="big">
          <b>{Math.round((plan.passed / total) * 100)}%</b>
          <span className="meta">passed</span>
          <span className="meta">
            {plan.total - plan.untested} of {plan.total} tested
          </span>
        </div>
        <div className="legend">
          {order
            .filter((s) => s !== 'skipped' || plan.skipped)
            .map((s) => (
              <div key={s} className="legend-row">
                <i style={{ background: STATUS[s].color }} />
                <span>{STATUS[s].label}</span>
                <b>{plan[s]}</b>
                <span className="meta">{Math.round((plan[s] / total) * 100)}%</span>
              </div>
            ))}
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <table className="results plan-runs">
        <thead>
          <tr>
            <th>Run</th>
            <th>Progress</th>
            <th>Passed</th>
            <th>Failed</th>
            <th>Untested</th>
          </tr>
        </thead>
        <tbody>
          {plan.runs.map((r) => (
            <tr key={r.ref} onClick={() => onOpenRun(r.ref)} className="clickable">
              <td>
                <span className="mono">{r.ref}</span> {r.name} {!r.open && <span className="badge">Closed</span>}
              </td>
              <td>
                <StatusBar c={r} />
              </td>
              <td>{r.passed}</td>
              <td>{r.failed}</td>
              <td>{r.untested}</td>
            </tr>
          ))}
          {!plan.runs.length && (
            <tr>
              <td colSpan={5} className="meta">
                No runs in this plan yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

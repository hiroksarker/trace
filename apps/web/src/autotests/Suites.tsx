import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Api, BrowserPlan, SuiteBody, TestEnvironment, TestSuite, TestSuiteDetail } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { errorOf, LastRun, RunMarks, when } from './shared';

type CaseRow = { ref: string; title: string; tags?: string[] };

/** Sets of tests to run as one: smoke, regression, an API. */
export function Suites({ api, projectKey, canManage, onOpenRun, onView }: {
  api: Api; projectKey: string; canManage: boolean; onOpenRun: (ref: string) => void; onView: (view: string, params?: Record<string, string>) => void;
}) {
  const [list, setList] = useState<TestSuite[] | null>(null);
  const [environments, setEnvironments] = useState<TestEnvironment[]>([]);
  const [editing, setEditing] = useState<TestSuiteDetail | 'new' | null>(null);
  const [removing, setRemoving] = useState('');
  const [plan, setPlan] = useState<{ id: string; plan: BrowserPlan } | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(() => api.suites(projectKey).then(setList, (e) => setError(errorOf(e))), [api, projectKey]);
  useEffect(() => void load(), [load]);
  useEffect(() => void api.environments(projectKey).then(setEnvironments, () => {}), [api, projectKey]);

  const act = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setBusy('');
    }
  };
  const run = (s: TestSuite) => act(`run ${s.id}`, async () => {
    const done = await api.runSuite(projectKey, s.id, false);
    if (done.run) onOpenRun(done.run);
  });
  const download = (s: TestSuite) => act(`file ${s.id}`, async () => {
    const { name, code } = await api.suitePlaywright(projectKey, s.id);
    const url = URL.createObjectURL(new Blob([code], { type: 'text/plain' }));
    Object.assign(document.createElement('a'), { href: url, download: `${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'suite'}.spec.ts` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  if (!list) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;
  const form = editing && (
    <Form
      api={api} projectKey={projectKey} old={editing === 'new' ? undefined : editing} environments={environments}
      onSaved={() => (setEditing(null), setPlan(null), void load())} onCancel={() => setEditing(null)} onEnvironments={() => onView('environments')}
    />
  );
  return (
    <div className="tm-page autotests">
      <div className="auto-bar">
        <p className="meta">Group tests and run them together, now or on a schedule. Browser and API tests can share a suite.</p>
        {canManage && list.length > 0 && <button className="primary" onClick={() => setEditing('new')}><Icon name="plus" /> Add suite</button>}
      </div>
      {error && <p className="error">{error}</p>}
      {editing === 'new' && form}
      {!list.length && editing !== 'new' && (
        <div className="empty-state">
          <h3>No suites yet</h3>
          <p className="meta">Start with a smoke suite: the few tests that say whether the app works at all.</p>
          {canManage && <button className="primary" onClick={() => setEditing('new')}>Add suite</button>}
        </div>
      )}
      {list.map((s) =>
        editing && editing !== 'new' && editing.id === s.id ? <div key={s.id}>{form}</div> : (
          <section key={s.id} className="tile">
            <div className="auto-head">
              <div>
                <h3>{s.name}</h3>
                {s.description && <p className="auto-about">{s.description}</p>}
                <span className="meta">
                  {s.cases} test{s.cases === 1 ? '' : 's'}{s.tag && <> · every test tagged <span className="chip">{s.tag}</span></>} · {s.environment ?? 'no environment'}
                  {s.firstCaseRef && <> · signs in once with <span className="mono">{s.firstCaseRef}</span></>}
                </span>
              </div>
              <div className="auto-last">
                <RunMarks runs={s.runs} onOpenRun={onOpenRun} />
                {s.runs[0] && <span className="meta"><LastRun run={s.runs[0]} onOpenRun={onOpenRun} /> · {when(s.runs[0].at)}</span>}
              </div>
              {canManage && (
                <button className="primary" disabled={!!busy || !s.environment || !s.cases} title={s.environment ? undefined : tr('Choose an environment first')} onClick={() => void run(s)}>
                  {busy === `run ${s.id}` ? 'Starting…' : 'Run'}
                </button>
              )}
            </div>
            <div className="auto-foot">
              {canManage && <button className="link" disabled={!!busy || !s.environment || !s.cases} onClick={() => void act(`plan ${s.id}`, async () => setPlan({ id: s.id, plan: await api.runSuite(projectKey, s.id, true) }))}>Check steps</button>}
              <button className="link" onClick={() => onView('testschedules', { suite: s.id })}>{s.schedules ? tr(`${s.schedules} schedule${s.schedules === 1 ? '' : 's'}`) : 'Schedule'}</button>
              <button className="link" disabled={!!busy || !s.cases} onClick={() => void download(s)}>Download as Playwright</button>
              {canManage && <button className="link" disabled={!!busy} onClick={() => void act('open', async () => setEditing(await api.suite(projectKey, s.id)))}>Edit</button>}
              {canManage && <button className="link danger-link" onClick={() => setRemoving(s.id)}>Delete</button>}
            </div>
            {removing === s.id && (
              <div className="tk-confirm" role="alertdialog" aria-label={tr(`Delete ${s.name}?`)}>
                <span>Delete this suite{s.schedules ? ' and its schedules' : ''}? Its tests and their results stay.</span>
                <button className="danger" onClick={() => void act('delete', async () => (await api.deleteSuite(projectKey, s.id), setRemoving(''), load()))}>Delete</button>
                <button className="ghost" onClick={() => setRemoving('')}>Keep it</button>
              </div>
            )}
            {plan?.id === s.id && <PlanView plan={plan.plan} onClose={() => setPlan(null)} />}
          </section>
        ),
      )}
    </div>
  );
}

/** Whether a runner can follow each test, before it is started. */
function PlanView({ plan, onClose }: { plan: BrowserPlan; onClose: () => void }) {
  return (
    <div className="auto-plan">
      <div className="auto-plan-head">
        <b>{plan.blocked ? tr(`${plan.runnable} ready, ${plan.blocked} blocked`) : tr(`A runner can follow all ${plan.runnable}`)}</b>
        <button className="link" onClick={onClose}>Hide</button>
      </div>
      <ul>
        {plan.cases.map((c) => (
          <li key={c.caseRef} className={c.runnable ? 'ok' : 'blocked'}>
            <Icon name={c.runnable ? 'check' : 'warn'} />
            <span><span className="mono">{c.caseRef}</span> {c.title}{c.blocked && <span className="auto-why">{c.blocked}</span>}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Form({ api, projectKey, old, environments, onSaved, onCancel, onEnvironments }: {
  api: Api; projectKey: string; old?: TestSuiteDetail; environments: TestEnvironment[]; onSaved: () => void; onCancel: () => void; onEnvironments: () => void;
}) {
  const [f, setF] = useState<SuiteBody>(() => ({
    name: old?.name ?? '', description: old?.description ?? '', tag: old?.tag ?? '', environmentId: old ? old.environmentId : environments[0]?.id ?? null, heal: old?.heal ?? true, firstCaseRef: old?.firstCaseRef ?? '',
    caseRefs: old?.cases.filter((c) => c.picked).map((c) => c.ref) ?? [],
  }));
  const [cases, setCases] = useState<CaseRow[]>([]);
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => void api.cases(projectKey).then((c) => setCases(c as CaseRow[]), (e) => setError(errorOf(e))), [api, projectKey]);
  const set = (patch: Partial<SuiteBody>) => setF({ ...f, ...patch });
  const tags = useMemo(() => [...new Set(cases.flatMap((c) => c.tags ?? []))].sort(), [cases]);
  const tagged = f.tag?.trim() ? cases.filter((c) => c.tags?.includes(f.tag!.trim())).length : 0;
  const picked = new Set(f.caseRefs);
  const q = find.trim().toLowerCase();
  const shown = cases.filter((c) => !q || `${c.ref} ${c.title}`.toLowerCase().includes(q)).sort((a, b) => Number(picked.has(b.ref)) - Number(picked.has(a.ref))).slice(0, 60);
  return (
    <form
      className="tile case-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          await api.saveSuite(projectKey, { ...f, name: f.name.trim(), description: f.description.trim(), tag: f.tag?.trim() || null, firstCaseRef: f.firstCaseRef?.trim().toUpperCase() || null }, old?.id);
          onSaved();
        } catch (err) {
          setError(errorOf(err));
          setBusy(false);
        }
      }}
    >
      <h3>{old ? `Edit ${old.name}` : 'Add suite'}</h3>
      <div className="auto-fields">
        <label>Name<input value={f.name} required maxLength={100} autoFocus placeholder="Smoke" onChange={(e) => set({ name: e.target.value })} /></label>
        <label>
          Environment
          <select value={f.environmentId ?? ''} onChange={(e) => set({ environmentId: e.target.value || null })}>
            <option value="">Choose where it runs</option>
            {environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </label>
        <label className="wide">What it is for<input value={f.description} maxLength={1000} placeholder="Can people sign in and order?" onChange={(e) => set({ description: e.target.value })} /></label>
      </div>
      {!environments.length && <p className="case-gaps">This project has no environment yet. <button type="button" className="link" onClick={onEnvironments}>Add one</button></p>}
      <fieldset className="auto-pick">
        <legend>Tests</legend>
        <label>
          Every test with this tag, now and later
          <input value={f.tag ?? ''} list="suite-tags" maxLength={100} placeholder="smoke" onChange={(e) => set({ tag: e.target.value })} />
          <datalist id="suite-tags">{tags.map((t) => <option key={t} value={t} />)}</datalist>
        </label>
        {f.tag?.trim() && <p className="meta">{tagged} test{tagged === 1 ? ' has' : 's have'} this tag.</p>}
        <label>And these<input type="search" value={find} placeholder="Find a test case" onChange={(e) => setFind(e.target.value)} /></label>
        <div className="auto-cases">
          {shown.map((c) => (
            <label key={c.ref} className="check-line">
              <input type="checkbox" checked={picked.has(c.ref)} onChange={(e) => set({ caseRefs: e.target.checked ? [...f.caseRefs, c.ref] : f.caseRefs.filter((r) => r !== c.ref) })} />
              <span className="mono">{c.ref}</span> {c.title}
            </label>
          ))}
          {!shown.length && <p className="meta">No test cases match.</p>}
        </div>
        {f.caseRefs.length > 0 && <p className="meta">{f.caseRefs.length} picked</p>}
      </fieldset>
      <div className="auto-fields">
        <label className="wide">
          Sign in once with this test (optional)
          <input value={f.firstCaseRef ?? ''} list="suite-first" maxLength={30} placeholder={tr(`A test that signs in, such as ${projectKey}-TC-1`)} onChange={(e) => set({ firstCaseRef: e.target.value })} />
          <datalist id="suite-first">{cases.map((c) => <option key={c.ref} value={c.ref}>{c.title}</option>)}</datalist>
          <span className="meta">A runner follows it first, and every other test starts signed in. Leave out the sign-in steps from those.</span>
        </label>
      </div>
      <label className="auto-switch">
        <input type="checkbox" className="switch-input" checked={f.heal} onChange={(e) => set({ heal: e.target.checked })} />
        <span><b>Heal steps</b><span className="meta">When a button or field was renamed, find it again and carry on. You decide under Healed steps whether the test should say the new name. What a test expects to see is never healed.</span></span>
      </label>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={busy || !f.name.trim() || (!f.tag?.trim() && !f.caseRefs.length)}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}

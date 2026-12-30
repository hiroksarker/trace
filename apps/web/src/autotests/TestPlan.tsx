import './explore.css';
import './codeplan.css';
import { useCallback, useEffect, useState } from 'react';
import type { Api, CodePlan, CodeProject, PlanStep, PlanTest, TestEnvironment } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { bare, PlanMap } from './PlanMap';
import { counted, lastOf, Mark, OUTCOME, s, shortPlace, Way } from './planParts';
import { errorOf, when } from './shared';

const WEIGHT = { 1: tr('Must'), 2: tr('Should'), 3: tr('Could') } as const;
const busyNow = (p?: CodePlan | null) => p?.status === 'waiting' || p?.status === 'reading';
/** Words that ask for the test account. */
const signsIn = (t: PlanTest) => t.steps.some((x) => x.text.includes('{{'));
const runs = (t: PlanTest) => t.ready && !t.leftOut && !t.problem;

type Change = Parameters<Api['changePlanTest']>[3];

/** The tests an app needs, worked out from its code: use cases, goals and steps, each step beside the line that says so. */
export function TestPlan({ api, projectKey, code, canRun, canWrite, onOpenRun, onView }: {
  api: Api; projectKey: string; /** The git project to open. */ code?: string; canRun: boolean; canWrite: boolean; onOpenRun: (ref: string) => void; onView: (view: string, params?: Record<string, string>) => void;
}) {
  const [projects, setProjects] = useState<CodeProject[] | null>(null);
  const [chosen, setChosen] = useState(code ?? '');
  const [plan, setPlan] = useState<CodePlan | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const project = projects?.find((p) => p.id === chosen) ?? projects?.find((p) => p.plan) ?? projects?.[0];
  const id = project?.id;
  useEffect(() => {
    const load = () => api.codeProjects(projectKey).then((d) => setProjects(d.projects), (e) => setError(errorOf(e)));
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 15_000);
    return () => clearInterval(t);
  }, [api, projectKey]);
  const load = useCallback(async () => {
    if (!id) return;
    try {
      setPlan(await api.codePlan(projectKey, id));
      setError('');
    } catch (e) {
      setError(errorOf(e));
    }
  }, [api, projectKey, id]);
  useEffect(() => {
    setPlan(undefined);
    void load();
  }, [load]);
  const running = !!plan?.tests.some((t) => lastOf(t) === 'waiting');
  const reading = busyNow(plan);
  useEffect(() => {
    if (!reading && !running) return;
    const t = setInterval(() => void load(), reading ? 1500 : 5000);
    return () => clearInterval(t);
  }, [reading, running, load]);

  if (!projects) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;
  if (!project) {
    return (
      <div className="tm-page autotests">
        <div className="empty-state">
          <h3>Plan tests from your code</h3>
          <p>A runner on your computer reads the code of your web app: its pages, forms, rules and messages. Trace makes a test plan from that, and runs it in a browser. The code stays on your computer.</p>
          <button className="primary" onClick={() => onView('codetests')}><Icon name="plus" /> Choose a git project</button>
        </div>
      </div>
    );
  }
  const make = async () => {
    setBusy(true);
    setError('');
    try {
      setPlan(await api.makeCodePlan(projectKey, project.id));
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setBusy(false);
    }
  };
  const old = project.awake && !project.canPlan;
  return (
    <div className="tm-page autotests code-plan">
      <div className="auto-bar">
        <p className="meta">The tests your app needs, worked out from its code. Each step names the line it comes from. The code itself stays on your computer.</p>
        <span className="auto-actions">
          {projects.length > 1 && (
            <select aria-label={tr('Git project')} value={project.id} onChange={(e) => setChosen(e.target.value)}>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          {canRun && plan?.map && <button disabled={busy || reading} onClick={() => void make()}><Icon name="refresh" /> {reading ? 'Reading…' : 'Read the code again'}</button>}
        </span>
      </div>
      {error && <p className="error">{error}</p>}
      {old && <p className="auto-banner"><Icon name="warn" /> <span>{tr(`The runner ${project.runner} is an older one that can’t read pages yet. Update Trace on that computer and start the runner again.`)}</span></p>}
      {reading && (
        <section className="tile auto-walking" role="status">
          <span className="auto-spin" />
          <div>
            <b>{project.awake ? tr(`Reading ${project.name}`) : tr(`Waiting for ${project.runner}`)}</b>
            <p className="meta">{project.awake ? tr('Which pages there are, what can be filled in and pressed, and what the app says then.') : tr('It reads the code as soon as the runner is started again on that computer.')}</p>
          </div>
        </section>
      )}
      {plan?.status === 'failed' && <p className="auto-banner bad"><Icon name="warn" /> <span><b>The code couldn’t be read.</b> {plan.error}</span></p>}
      {plan === null && (
        <div className="empty-state">
          <h3>{tr(`No test plan for ${project.name} yet`)}</h3>
          <p>The runner reads which pages, forms, rules and messages are in the code. It takes a few seconds, needs no AI, and nothing runs yet.</p>
          {canRun ? <button className="primary" disabled={busy || old} onClick={() => void make()}><Icon name="roadmap" /> Make a test plan</button> : <p className="meta">Someone who can manage test runs can make one.</p>}
        </div>
      )}
      {plan?.map && <Plan key={project.id} api={api} projectKey={projectKey} project={project} plan={plan} canRun={canRun} canWrite={canWrite} onPlan={setPlan} onOpenRun={onOpenRun} onView={onView} />}
    </div>
  );
}

function Plan({ api, projectKey, project, plan, canRun, canWrite, onPlan, onOpenRun, onView }: {
  api: Api; projectKey: string; project: CodeProject; plan: CodePlan; canRun: boolean; canWrite: boolean; onPlan: (p: CodePlan) => void; onOpenRun: (ref: string) => void; onView: (view: string) => void;
}) {
  const [shape, setShape] = useState<'list' | 'map'>('list');
  const [open, setOpen] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [environments, setEnvironments] = useState<TestEnvironment[]>([]);
  const [where, setWhere] = useState<string | null>(null);
  const [address, setAddress] = useState(plan.baseUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => void api.environments(projectKey).then(setEnvironments, () => {}), [api, projectKey]);
  const tests = counted(plan);
  const others = plan.tests.filter((t) => t.leftOut || t.gone);
  const shown = plan.tests.find((t) => t.id === open) ?? tests.find((t) => lastOf(t) === 'failed') ?? tests[0];
  const cases = [...new Set(tests.map((t) => t.useCase))];
  const chosen = tests.filter((t) => picked.has(t.id) && runs(t));
  const next = chosen.length ? chosen : tests.filter(runs);
  const failed = tests.filter((t) => lastOf(t) === 'failed');
  const here = environments.find((e) => address && new URL(e.baseUrl).origin === originOf(address));
  const env = where ?? plan.environmentId ?? here?.id ?? '';
  const environment = environments.find((e) => e.id === env);
  const names = new Set(environment?.variables.map((v) => v.name));
  const account = next.filter((t) => signsIn(t) && !(names.has('user') && names.has('password'))).length;
  const pick = (ids: string[], on: boolean) => {
    const set = new Set(picked);
    for (const x of ids) on ? set.add(x) : set.delete(x);
    setPicked(set);
  };
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await work();
      return true;
    } catch (e) {
      setError(errorOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const change = (t: PlanTest, body: Change) => act(async () => onPlan(await api.changePlanTest(projectKey, project.id, t.id, body)));
  const run = () => act(async () => onOpenRun((await api.runCodePlan(projectKey, project.id, { ids: next.map((t) => t.id), ...(environment ? { environmentId: environment.id } : { baseUrl: address.trim() }) })).run));
  const show = (id: string) => {
    setOpen(id);
    setShape('list');
  };
  const map = plan.map!;
  const missing = bare(plan);
  const count = (o: string) => tests.filter((t) => lastOf(t) === o).length;
  return (
    <>
      <div className="cp-sum">
        <span><b>{tests.length}</b> {tests.length === 1 ? 'test' : 'tests'}</span>
        <span><b>{cases.length}</b> {cases.length === 1 ? 'use case' : 'use cases'}</span>
        <span><b>{map.pages.length}</b> {map.pages.length === 1 ? 'page' : 'pages'}</span>
        {tests.some((t) => t.last.length) && (
          <span className="cp-went">
            {(['passed', 'failed', 'blocked', 'waiting', 'new'] as const).map((o) => count(o) > 0 && <span key={o} className={o}><i />{count(o)} {OUTCOME[o].toLowerCase()}</span>)}
          </span>
        )}
        {missing.length > 0 && <span className="cp-bare" title={missing.map((p) => p.route).join(', ')}>{tr(`${missing.length} page${s(missing.length)} without a test`)}</span>}
        <span className="spacer" />
        <span className="meta">{map.framework}{map.app && ` · ${map.app}`}{plan.readAt && ` · ${tr(`Read ${when(plan.readAt)}`)}`}</span>
        <div className="seg" role="group" aria-label={tr('How to show the plan')}>
          <button className={shape === 'list' ? 'on' : ''} aria-pressed={shape === 'list'} onClick={() => setShape('list')}>Plan</button>
          <button className={shape === 'map' ? 'on' : ''} aria-pressed={shape === 'map'} onClick={() => setShape('map')}>Map</button>
        </div>
      </div>
      {map.notes.map((n) => <p key={n} className="code-problem"><Icon name="warn" /> {n}</p>)}
      {!plan.tests.length && <div className="empty-state"><h3>No tests follow from this code</h3><p>No forms, messages or headings were found in it. A runner can look at the running app instead.</p><button onClick={() => onView('explore')}><Icon name="globe" /> Explore the app</button></div>}
      {shape === 'map' && <PlanMap api={api} plan={plan} onOpen={show} />}
      {shape === 'list' && shown && (
        <div className="cp-list">
          <div className="cp-cases">
            {cases.map((c) => {
              const mine = tests.filter((t) => t.useCase === c);
              const can = mine.filter(runs).map((t) => t.id);
              const n = can.filter((x) => picked.has(x)).length;
              return (
                <section key={c} aria-label={c}>
                  <h3>
                    {canRun && can.length > 0 && <input type="checkbox" aria-label={tr(`All tests of ${c}`)} checked={n === can.length} ref={(e) => void (e && (e.indeterminate = n > 0 && n < can.length))} onChange={() => pick(can, n < can.length)} />}
                    <span>{c}</span> <span className="meta">{mine.length}</span>
                  </h3>
                  {mine.map((t) => <Row key={t.id} t={t} on={t === shown} canRun={canRun} picked={picked.has(t.id)} onPick={(on) => pick([t.id], on)} onOpen={() => setOpen(t.id)} />)}
                </section>
              );
            })}
            {others.length > 0 && (
              <details>
                <summary>{tr(`Not in the plan: ${others.length}`)}</summary>
                {others.map((t) => <Row key={t.id} t={t} on={t === shown} canRun={false} picked={false} onPick={() => {}} onOpen={() => setOpen(t.id)} />)}
              </details>
            )}
          </div>
          <Detail key={shown.id} api={api} plan={plan} t={shown} busy={busy} canWrite={canWrite} onChange={(body) => change(shown, body)} onOpenRun={onOpenRun} />
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {canRun && tests.length > 0 && (
        <div className="site-decide">
          {account > 0 && (
            <p className="site-said cp-account">
              <Icon name="warn" /> <span>{tr(`${account} of them sign${account === 1 ? 's' : ''} in. Choose an environment that has a user and a password, or ${account === 1 ? 'it is' : 'they are'} marked as blocked.`)}</span>
              <button className="link" onClick={() => onView('environments')}>Environments</button>
            </p>
          )}
          <b>{chosen.length ? tr(`${chosen.length} chosen`) : tr('The whole plan')}</b>
          {chosen.length > 0 && <button className="link" onClick={() => setPicked(new Set())}>Clear</button>}
          {!chosen.length && failed.length > 0 && <button onClick={() => setPicked(new Set(failed.map((t) => t.id)))}>{tr(`Choose the ${failed.length} that failed`)}</button>}
          {/\/\/(?:localhost|127\.)/.test(environment?.baseUrl ?? address) && <p className="meta cp-start">Start your app first, on the computer that has the runner.</p>}
          <span className="spacer" />
          <select aria-label={tr('Where the app runs')} value={env} onChange={(e) => setWhere(e.target.value)}>
            {environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            <option value="">Another address</option>
          </select>
          {!environment && <input type="url" className="cp-address" aria-label={tr('App address')} value={address} placeholder="http://localhost:3000" onChange={(e) => setAddress(e.target.value)} />}
          <button className="primary" disabled={busy || !next.length || (!environment && !originOf(address))} onClick={() => void run()}><Icon name="play" /> {tr(`Run ${next.length} test${s(next.length)}`)}</button>
        </div>
      )}
    </>
  );
}

const originOf = (address: string) => {
  try {
    const u = new URL(address.trim());
    return /^https?:$/.test(u.protocol) ? u.origin : '';
  } catch {
    return '';
  }
};

function Row({ t, on, canRun, picked, onPick, onOpen }: { t: PlanTest; on: boolean; canRun: boolean; picked: boolean; onPick: (on: boolean) => void; onOpen: () => void }) {
  return (
    <div className={`cp-row ${on ? 'on' : ''}`}>
      {canRun && <input type="checkbox" aria-label={t.title} disabled={!runs(t)} checked={picked && runs(t)} onChange={(e) => onPick(e.target.checked)} />}
      <button aria-current={on} onClick={onOpen}>
        <Mark t={t} />
        <span>{t.title}</span>
        {!t.ready ? <span className="site-asks">Needs an answer</span> : t.problem ? <span className="site-asks">Needs a change</span> : <span className={`site-weight w${t.priority}`}>{WEIGHT[t.priority]}</span>}
      </button>
    </div>
  );
}

function Detail({ api, plan, t, busy, canWrite, onChange, onOpenRun }: { api: Api; plan: CodePlan; t: PlanTest; busy: boolean; canWrite: boolean; onChange: (body: Change) => Promise<boolean>; onOpenRun: (ref: string) => void }) {
  const [editing, setEditing] = useState(false);
  const last = t.last[0];
  if (editing) return <Edit plan={plan} t={t} busy={busy} onClose={() => setEditing(false)} onSave={async (body) => void ((await onChange(body)) && setEditing(false))} />;
  return (
    <section className="tile cp-test" aria-label={t.title}>
      <div className="cp-head">
        <h3>{t.title}</h3>
        {canWrite && !t.gone && (
          <span className="auto-actions">
            {!t.leftOut && <button onClick={() => setEditing(true)}><Icon name="edit" /> Edit</button>}
            <button disabled={busy} onClick={() => void onChange({ leftOut: !t.leftOut })}>{t.leftOut ? 'Put it back' : 'Leave out'}</button>
          </span>
        )}
      </div>
      <p className="cp-goal"><b>Goal</b> {t.goal}</p>
      <p className="meta cp-about">
        <span>{WEIGHT[t.priority]}</span>
        {t.caseRef && <span className="mono">{t.caseRef}</span>}
        {t.edited && <span>Changed by hand, so reading the code again leaves it as it is</span>}
        {t.gone && <span className="site-asks">The code no longer calls for this test</span>}
        {t.caseChanged && <span className="site-asks">{tr(`Someone changed the steps in ${t.caseRef}, and those are the ones that run`)}</span>}
      </p>
      <Way api={api} plan={plan} t={t} />
      {last && (
        <p className={`cp-last ${lastOf(t)}`}>
          <Mark t={t} /> <b>{OUTCOME[lastOf(t)]}</b> <button className="link" onClick={() => onOpenRun(last.run)}>{last.run}</button>
          {last.message && lastOf(t) !== 'passed' && <span>{last.message.split('\n')[0]}</span>}
        </p>
      )}
      <ol className="cp-steps">
        {t.steps.map((x, i) => {
          const stop = last?.line === i && lastOf(t) === 'failed';
          const past = lastOf(t) === 'passed' || (lastOf(t) === 'failed' && i < (last?.line ?? 0));
          const never = lastOf(t) === 'failed' && last?.line != null && i > last.line;
          return (
            <li key={i} className={`${x.kind} ${stop ? 'stop' : past ? 'past' : never ? 'never' : ''}`}>
              <i title={x.kind === 'do' ? tr('Do') : tr('Check')} role="img" aria-label={x.kind === 'do' ? tr('Do') : tr('Check')}>{x.kind === 'check' ? <Icon name={stop ? 'close' : 'check'} /> : <Icon name={stop ? 'close' : 'arrow'} />}</i>
              <span>{x.text}</span>
              {x.at && <span className="cp-at mono" title={x.at}>{shortPlace(x.at)}</span>}
            </li>
          );
        })}
      </ol>
      {t.problem && <p className="site-asks">{tr(`A runner can’t follow this: ${t.problem}`)}</p>}
      {!t.ready && !t.leftOut && <Answer canWrite={canWrite} busy={busy} onSave={(text) => onChange({ steps: [...t.steps, { kind: 'check', text }] })} />}
    </section>
  );
}

/** The code doesn't say what the page shows after a request; a person does. */
function Answer({ canWrite, busy, onSave }: { canWrite: boolean; busy: boolean; onSave: (text: string) => Promise<boolean> }) {
  const [sees, setSees] = useState('');
  if (!canWrite) return <p className="site-ask">It still needs someone to say what the page should show at the end.</p>;
  const quote = sees.includes('"') ? "'" : '"';
  return (
    <form
      className="site-ask"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(`See ${quote}${sees.trim()}${quote}`);
      }}
    >
      <label>
        What should the page show then?
        <input value={sees} required maxLength={200} placeholder={tr('Such as Order placed')} onChange={(e) => setSees(e.target.value)} />
      </label>
      <button disabled={busy || !sees.trim()}>Save</button>
    </form>
  );
}

function Edit({ plan, t, busy, onSave, onClose }: { plan: CodePlan; t: PlanTest; busy: boolean; onSave: (body: Change) => Promise<void>; onClose: () => void }) {
  const [title, setTitle] = useState(t.title);
  const [goal, setGoal] = useState(t.goal);
  const [useCase, setUseCase] = useState(t.useCase);
  const [steps, setSteps] = useState<(PlanStep & { id: number })[]>(t.steps.map((x, id) => ({ ...x, id })));
  const set = (id: number, to: Partial<PlanStep>) => setSteps(steps.map((x) => (x.id === id ? { ...x, ...to } : x)));
  const add = (after: number) => {
    const at = steps.findIndex((x) => x.id === after) + 1;
    setSteps([...steps.slice(0, at), { id: Math.max(...steps.map((x) => x.id)) + 1, kind: 'check', text: '' }, ...steps.slice(at)]);
  };
  return (
    <form
      className="tile cp-test cp-edit"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave({ title: title.trim(), goal: goal.trim(), useCase: useCase.trim(), steps: steps.filter((x) => x.text.trim()).map(({ id: _, ...x }) => x) });
      }}
    >
      <label>Title<input value={title} required maxLength={300} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>Use case<input value={useCase} required maxLength={100} list="cp-cases" onChange={(e) => setUseCase(e.target.value)} /></label>
      <datalist id="cp-cases">{[...new Set(plan.tests.map((x) => x.useCase))].map((c) => <option key={c} value={c} />)}</datalist>
      <label>Goal<textarea value={goal} rows={3} maxLength={1000} onChange={(e) => setGoal(e.target.value)} /></label>
      <fieldset>
        <legend>Steps</legend>
        {steps.map((x, i) => (
          <div key={x.id} className="cp-line">
            <select aria-label={tr(`Kind of step ${i + 1}`)} value={x.kind} disabled={i === 0} onChange={(e) => set(x.id, { kind: e.target.value as PlanStep['kind'] })}>
              <option value="do">Do</option>
              <option value="check">Check</option>
            </select>
            <input aria-label={tr(`Step ${i + 1}`)} value={x.text} maxLength={1000} placeholder={x.kind === 'do' ? 'Click "Save"' : 'See "Saved"'} onChange={(e) => set(x.id, { text: e.target.value })} />
            <button type="button" className="icon-btn" aria-label={tr(`Add a step after step ${i + 1}`)} title={tr('Add a step here')} onClick={() => add(x.id)}><Icon name="plus" /></button>
            <button type="button" className="icon-btn" aria-label={tr(`Remove step ${i + 1}`)} title={tr('Remove')} disabled={i === 0} onClick={() => setSteps(steps.filter((q) => q.id !== x.id))}><Icon name="trash" /></button>
          </div>
        ))}
      </fieldset>
      <div className="actions">
        <button type="button" onClick={onClose}>Cancel</button>
        <button className="primary" disabled={busy}>Save</button>
      </div>
    </form>
  );
}

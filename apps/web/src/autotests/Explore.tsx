import { useCallback, useEffect, useState } from 'react';
import type { AiSettings, Api, Exploration, ExplorationRow, TestEnvironment, TestSuite } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { errorOf, when } from './shared';
import { type Choice, Flows, PageParts, SiteMap } from './SitePages';

const PROBLEM = { broken: tr('Page doesn’t open'), error: tr('Script error'), request: tr('Failed request') };
const busyNow = (s?: string) => s === 'queued' || s === 'running';

/** A runner walks through an app; Trace works out which tests each part of it can have, and a person picks the ones to keep. */
export function Explore({ api, projectKey, canRun, canWrite, site, onOpenRun, onView }: {
  api: Api; projectKey: string; canRun: boolean; canWrite: boolean; /** The address to start with, from a page that knows it. */ site?: string; onOpenRun: (ref: string) => void; onView: (view: string, params?: Record<string, string>) => void;
}) {
  const [list, setList] = useState<ExplorationRow[] | null>(null);
  const [environments, setEnvironments] = useState<TestEnvironment[]>([]);
  const [suites, setSuites] = useState<TestSuite[]>([]);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [id, setId] = useState('');
  const [x, setX] = useState<Exploration | null>(null);
  const [starting, setStarting] = useState(site !== undefined);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const rows = await api.explorations(projectKey);
      setList(rows);
      const open = id || rows[0]?.id || '';
      setX(open ? await api.exploration(projectKey, open) : null);
      setError('');
    } catch (e) {
      setError(errorOf(e));
    }
  }, [api, projectKey, id]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    api.environments(projectKey).then(setEnvironments, () => {});
    api.suites(projectKey).then(setSuites, () => {});
    api.aiSettings().then(setAi, () => {});
  }, [api, projectKey]);
  const waiting = busyNow(x?.status);
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void load(), 1500);
    return () => clearInterval(t);
  }, [waiting, load]);

  if (!list) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;
  const form = canRun && (starting || !list.length);
  return (
    <div className="tm-page autotests">
      <div className="auto-bar">
        <p className="meta">A runner opens your app, follows its links and notes the parts of each page. Trace works out which tests each part can have, and flows over several pages. It presses no buttons and sends no forms.</p>
        {canRun && !form && <button className="primary" onClick={() => setStarting(true)}><Icon name="globe" /> Explore again</button>}
      </div>
      {error && <p className="error">{error}</p>}
      {form && (
        <Form
          api={api} projectKey={projectKey} site={site} environments={environments} onEnvironments={() => onView('environments')}
          onCancel={list.length ? () => setStarting(false) : undefined} onStarted={(e) => (setStarting(false), setId(e.id), setX(e))}
        />
      )}
      {!list.length && !canRun && <div className="empty-state"><h3>Nothing explored yet</h3></div>}
      {!form && list.length > 1 && (
        <label className="auto-which">
          Exploration
          <select value={x?.id ?? ''} onChange={(e) => setId(e.target.value)}>
            {list.map((r) => <option key={r.id} value={r.id}>{`${r.environment ?? r.baseUrl} ${r.startPath} · ${when(r.createdAt)}`}</option>)}
          </select>
        </label>
      )}
      {!form && x?.status === 'queued' && (
        <section className="tile auto-walking" role="status">
          <span className="auto-spin" />
          <div>
            <b>Waiting for a runner</b>
            <p className="meta">It starts as soon as a runner is free. <button className="link" onClick={() => onView('autotests')}>Connect a runner</button></p>
          </div>
        </section>
      )}
      {!form && x?.status === 'running' && <SiteMap api={api} x={x} open="" onOpen={() => {}} traced={[]} />}
      {!form && x?.status === 'failed' && <p className="auto-banner bad"><Icon name="warn" /> <span><b>The runner couldn’t explore this app.</b> {x.error}
        {canRun && /ERR_INVALID_AUTH|asks the browser for a user/.test(x.error ?? '') && (
          <> <button className="link" onClick={() => onView('environments', x.environmentId ? { edit: x.environmentId } : { site: x.baseUrl })}>Add the login</button></>
        )}</span></p>}
      {!form && x?.status === 'done' && <Found key={x.id} api={api} projectKey={projectKey} x={x} suites={suites} ai={!!ai?.configured} canWrite={canWrite} canRun={canRun} onOpenRun={onOpenRun} onChanged={load} />}
    </div>
  );
}

function Form({ api, projectKey, site, environments, onStarted, onCancel, onEnvironments }: {
  api: Api; projectKey: string; site?: string; environments: TestEnvironment[]; onStarted: (x: Exploration) => void; onCancel?: () => void; onEnvironments: () => void;
}) {
  const [environmentId, setEnvironmentId] = useState<string | null>(site ? '' : null);
  const [baseUrl, setBaseUrl] = useState(site ?? '');
  const [startPath, setStartPath] = useState('/');
  const [maxPages, setMaxPages] = useState(25);
  const [goal, setGoal] = useState('');
  const [first, setFirst] = useState('');
  const [cases, setCases] = useState<{ ref: string; title: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => void api.cases(projectKey).then(setCases, () => {}), [api, projectKey]);
  const env = environmentId ?? environments[0]?.id ?? '';
  return (
    <form
      className="tile case-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          onStarted(await api.explore(projectKey, {
            ...(env ? { environmentId: env } : { baseUrl: baseUrl.trim() }), startPath: startPath.trim() || '/', maxPages, goal: goal.trim(),
            ...(first.trim() ? { firstCaseRef: first.trim().toUpperCase() } : {}),
          }));
        } catch (err) {
          setError(errorOf(err));
          setBusy(false);
        }
      }}
    >
      <h3>Explore an app</h3>
      <div className="auto-fields">
        <label>
          Where
          <select value={env} onChange={(e) => setEnvironmentId(e.target.value)}>
            {environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            <option value="">Another address</option>
          </select>
        </label>
        {!env && <label>App address<input type="url" required value={baseUrl} placeholder="https://staging.example.com" onChange={(e) => setBaseUrl(e.target.value)} /></label>}
        <label>Start at<input value={startPath} required pattern="/.*" title="A path such as /login" onChange={(e) => setStartPath(e.target.value)} /></label>
        <label>Pages, at most<input type="number" min={1} max={50} required value={maxPages || ''} onChange={(e) => setMaxPages(Number(e.target.value))} /></label>
        <label className="wide">
          Follow this test first (optional)
          <input value={first} list="explore-first" placeholder={tr(`A test that signs in, such as ${projectKey}-TC-1`)} onChange={(e) => setFirst(e.target.value)} />
          <datalist id="explore-first">{cases.map((c) => <option key={c.ref} value={c.ref}>{c.title}</option>)}</datalist>
        </label>
        <label className="wide">What matters most (optional)<input value={goal} maxLength={1000} placeholder="Ordering and paying" onChange={(e) => setGoal(e.target.value)} /></label>
      </div>
      {!environments.length && <p className="meta">Tests that sign in need an account to use. <button type="button" className="link" onClick={onEnvironments}>Add an environment</button></p>}
      {!env && /\/\/(?:localhost|127\.)/.test(baseUrl) && <p className="meta">Start the app first. The runner has to be on the same computer.</p>}
      {error && <p className="error">{error}</p>}
      <div className="actions">
        {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
        <button className="primary" disabled={busy}>{busy ? 'Starting…' : 'Explore'}</button>
      </div>
    </form>
  );
}

type Tab = 'pages' | 'flows' | 'problems';

function Found({ api, projectKey, x, suites, ai, canWrite, canRun, onOpenRun, onChanged }: {
  api: Api; projectKey: string; x: Exploration; suites: TestSuite[]; ai: boolean; canWrite: boolean; canRun: boolean; onOpenRun: (ref: string) => void; onChanged: () => Promise<void>;
}) {
  const [tab, setTab] = useState<Tab>('pages');
  const [path, setPath] = useState(x.pages[0]?.path ?? '');
  const [traced, setTraced] = useState<string[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [suiteId, setSuiteId] = useState('');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [added, setAdded] = useState<string[]>([]);
  const [error, setError] = useState('');
  const act = async (what: string, fn: () => Promise<string>) => {
    setBusy(what);
    setError('');
    setNote('');
    setAdded([]);
    try {
      setNote(await fn());
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setBusy('');
    }
  };
  const waiting = x.drafts.filter((d) => d.status === 'waiting' && !d.had);
  const chosen = waiting.filter((d) => picked.has(d.id));
  const asking = chosen.filter((d) => !d.ready).length;
  const ids = chosen.map((d) => d.id);
  const choice: Choice = {
    picked, canWrite,
    pick: (some, on) => setPicked((p) => {
      const next = new Set(p);
      for (const id of some) on ? next.add(id) : next.delete(id);
      return next;
    }),
    answer: async (id, sees) => {
      try {
        setError('');
        await api.answerExplorationDraft(projectKey, x.id, id, sees);
        choice.pick([id], true);
        await onChanged();
      } catch (e) {
        setError(errorOf(e));
      }
    },
  };
  const decide = (what: string, fn: () => Promise<string>) => act(what, async () => {
    const said = await fn();
    setPicked(new Set());
    await onChanged();
    return said;
  });
  const accept = () => decide('accept', async () => {
    const r = await api.acceptExplorationDrafts(projectKey, x.id, ids, suiteId || undefined);
    setAdded(r.runnable);
    if (r.failed.length) setError(tr(`${r.failed[0].title}: ${r.failed[0].reason}`));
    return tr(`${r.accepted.length} test case${r.accepted.length === 1 ? '' : 's'} added.`);
  });
  const run = () => act('run', async () => {
    const r = await api.startBrowserRun(projectKey, {
      ...(x.environmentId ? { environmentId: x.environmentId } : { baseUrl: x.baseUrl }), name: tr(`Tests of ${x.environment ?? x.baseUrl}`), caseRefs: added,
    }, false);
    if (r.run) onOpenRun(r.run);
    return '';
  });
  const journeys = () => act('ai', async () => {
    const r = await api.aiExplorationDrafts(projectKey, x.id);
    await onChanged();
    return tr(r.dropped ? `${r.added} drafted. ${r.dropped} left out: they named something the runner didn't see, or couldn't be followed.` : `${r.added} drafted.`);
  });
  const open = (to: string) => {
    setPath(to);
    setTab('pages');
  };
  const page = x.pages.find((p) => p.path === path) ?? x.pages[0];
  const TABS: [Tab, string][] = [['pages', tr('Page by page')], ['flows', `${tr('Test flows')} ${x.drafts.filter((d) => !d.page && d.status !== 'rejected').length}`], ['problems', `${tr('Problems')} ${x.problems.length}`]];
  return (
    <>
      <SiteMap api={api} x={x} open={tab === 'pages' ? page.path : ''} onOpen={open} traced={traced} />
      <div className="site-views">
        <div className="seg" role="group" aria-label={tr('What to look at')}>
          {TABS.map(([v, label]) => <button key={v} className={tab === v ? 'on' : ''} aria-pressed={tab === v} onClick={() => (setTab(v), setTraced([]))}>{label}</button>)}
        </div>
        {x.stepsBefore > 0 && <span className="meta">{tr(`Each test starts with the ${x.stepsBefore} steps you chose to follow first`)}</span>}
        <span className="spacer" />
        {canWrite && ai && tab === 'flows' && <button disabled={!!busy} onClick={() => void journeys()}><Icon name="sparkle" /> {busy === 'ai' ? 'Drafting…' : 'Draft journeys with AI'}</button>}
      </div>
      {tab === 'pages' && <PageParts key={page.path} api={api} page={page} drafts={x.drafts.filter((d) => d.page === page.path && d.status !== 'rejected')} choice={choice} onOpen={open} />}
      {tab === 'flows' && <Flows api={api} x={x} choice={choice} onTrace={setTraced} />}
      {tab === 'problems' && (
        <section className="tile">
          <h3>Problems found</h3>
          {x.problems.map((p, i) => (
            <div key={i} className="explore-problem">
              <b>{PROBLEM[p.kind]}</b>
              <span className="mono">{p.path}</span>
              <span className="meta">{p.message}{p.from && <> · linked from <span className="mono">{p.from}</span></>}</span>
            </div>
          ))}
          {!x.problems.length && <p className="meta">Every page opened, with no script errors or failed requests.</p>}
        </section>
      )}
      {error && <p className="error">{error}</p>}
      {(note || (canWrite && waiting.length > 0)) && (
        <div className="site-decide">
          {note && (
            <p className="site-said" role="status">
              <Icon name="check" /> <b>{note}</b>
              {canRun && added.length > 0 && <button className="primary" disabled={!!busy} onClick={() => void run()}><Icon name="play" /> {added.length === 1 ? 'Run it now' : tr(`Run ${added.length} tests now`)}</button>}
            </p>
          )}
          {canWrite && waiting.length > 0 && (
            <>
              <b>{ids.length ? tr(`${ids.length} chosen`) : 'Choose the tests to keep'}</b>
              {!ids.length && <button onClick={() => setPicked(new Set(waiting.filter((d) => d.ready && d.priority < 3).map((d) => d.id)))}>The important ones that are ready</button>}
              {!ids.length && <button onClick={() => setPicked(new Set(waiting.map((d) => d.id)))}>{tr(`All ${waiting.length}`)}</button>}
              {ids.length > 0 && <button className="link" onClick={() => setPicked(new Set())}>Clear</button>}
              {asking > 0 && <span className="site-asks">{tr(`${asking} without an answer: a person has to run ${asking === 1 ? 'it' : 'those'}`)}</span>}
              <span className="spacer" />
              <select aria-label="Add to a suite" value={suiteId} onChange={(e) => setSuiteId(e.target.value)}>
                <option value="">No suite</option>
                {suites.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}
              </select>
              <button disabled={!!busy || !ids.length} onClick={() => void decide('reject', async () => tr(`${(await api.rejectExplorationDrafts(projectKey, x.id, ids)).rejected} turned down.`))}>Turn down</button>
              <button className="primary" disabled={!!busy || !ids.length} onClick={() => void accept()}>{busy === 'accept' ? 'Adding…' : ids.length ? tr(`Add ${ids.length} test${ids.length === 1 ? '' : 's'}`) : 'Add tests'}</button>
            </>
          )}
        </div>
      )}
    </>
  );
}

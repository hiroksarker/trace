import { useCallback, useEffect, useState } from 'react';
import type { AiSettings, Api, Exploration, ExplorationRow, TestEnvironment, TestSuite } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { errorOf, when } from './shared';

const PROBLEM = { broken: tr('Page doesn’t open'), error: tr('Script error'), request: tr('Failed request') };
const busyNow = (s?: string) => s === 'queued' || s === 'running';

/** A runner walks through an app; Trace drafts tests from what it saw, and a person picks the ones to keep. */
export function Explore({ api, projectKey, canRun, canWrite, onView }: { api: Api; projectKey: string; canRun: boolean; canWrite: boolean; onView: (view: string) => void }) {
  const [list, setList] = useState<ExplorationRow[] | null>(null);
  const [environments, setEnvironments] = useState<TestEnvironment[]>([]);
  const [suites, setSuites] = useState<TestSuite[]>([]);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [id, setId] = useState('');
  const [x, setX] = useState<Exploration | null>(null);
  const [starting, setStarting] = useState(false);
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
    const t = setInterval(() => void load(), 2500);
    return () => clearInterval(t);
  }, [waiting, load]);

  if (!list) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;
  const form = canRun && (starting || !list.length);
  return (
    <div className="tm-page autotests">
      <div className="auto-bar">
        <p className="meta">A runner opens your app, follows its links and notes what is on each page. Trace drafts tests from that. It presses no buttons and sends no forms.</p>
        {canRun && !form && <button className="primary" onClick={() => setStarting(true)}><Icon name="globe" /> Explore again</button>}
      </div>
      {error && <p className="error">{error}</p>}
      {form && (
        <Form
          api={api} projectKey={projectKey} environments={environments} onEnvironments={() => onView('environments')}
          onCancel={list.length ? () => setStarting(false) : undefined} onStarted={(e) => (setStarting(false), setId(e.id), setX(e))}
        />
      )}
      {!list.length && !canRun && <div className="empty-state"><h3>Nothing explored yet</h3></div>}
      {list.length > 1 && (
        <label className="auto-which">
          Exploration
          <select value={x?.id ?? ''} onChange={(e) => setId(e.target.value)}>
            {list.map((r) => <option key={r.id} value={r.id}>{`${r.environment ?? r.baseUrl} ${r.startPath} · ${when(r.createdAt)}`}</option>)}
          </select>
        </label>
      )}
      {x && busyNow(x.status) && (
        <section className="tile auto-walking" role="status">
          <span className="auto-spin" />
          <div>
            <b>{x.status === 'queued' ? 'Waiting for a runner' : 'Walking through your app'}</b>
            <p className="meta">{x.status === 'queued' ? 'It starts as soon as a runner is free. With Docker, start one with docker compose --profile runner up -d.' : 'This page updates by itself.'}</p>
          </div>
        </section>
      )}
      {x?.status === 'failed' && <p className="auto-banner bad"><Icon name="warn" /> <span><b>The runner couldn’t explore this app.</b> {x.error}</span></p>}
      {x?.status === 'done' && <Found key={x.id} api={api} projectKey={projectKey} x={x} suites={suites} ai={!!ai?.configured} canWrite={canWrite} onChanged={load} />}
    </div>
  );
}

function Form({ api, projectKey, environments, onStarted, onCancel, onEnvironments }: {
  api: Api; projectKey: string; environments: TestEnvironment[]; onStarted: (x: Exploration) => void; onCancel?: () => void; onEnvironments: () => void;
}) {
  const [environmentId, setEnvironmentId] = useState<string | null>(null);
  const [baseUrl, setBaseUrl] = useState('');
  const [startPath, setStartPath] = useState('/');
  const [maxPages, setMaxPages] = useState(15);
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
      {error && <p className="error">{error}</p>}
      <div className="actions">
        {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
        <button className="primary" disabled={busy}>{busy ? 'Starting…' : 'Explore'}</button>
      </div>
    </form>
  );
}

function Found({ api, projectKey, x, suites, ai, canWrite, onChanged }: {
  api: Api; projectKey: string; x: Exploration; suites: TestSuite[]; ai: boolean; canWrite: boolean; onChanged: () => Promise<void>;
}) {
  const waiting = x.drafts.filter((d) => d.status === 'waiting');
  const decided = x.drafts.filter((d) => d.status !== 'waiting');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(waiting[0]?.id ?? '');
  const [suiteId, setSuiteId] = useState('');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const act = async (what: string, fn: () => Promise<string>) => {
    setBusy(what);
    setError('');
    setNote('');
    try {
      setNote(await fn());
      setPicked(new Set());
      await onChanged();
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setBusy('');
    }
  };
  const ids = waiting.filter((d) => picked.has(d.id)).map((d) => d.id);
  const accept = () => act('accept', async () => {
    const r = await api.acceptExplorationDrafts(projectKey, x.id, ids, suiteId || undefined);
    if (r.failed.length) throw new Error(tr(`${r.accepted.length} added. ${r.failed[0].title}: ${r.failed[0].reason}`));
    return tr(`${r.accepted.length} test case${r.accepted.length === 1 ? '' : 's'} added.`);
  });
  const journeys = () => act('ai', async () => {
    const r = await api.aiExplorationDrafts(projectKey, x.id);
    return tr(r.dropped ? `${r.added} drafted. ${r.dropped} left out: they named something the runner didn't see, or couldn't be followed.` : `${r.added} drafted.`);
  });
  const toggle = (id: string) => setPicked((p) => {
    const next = new Set(p);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  return (
    <div className="tm-cols explore-cols">
      <section className="tile">
        <div className="auto-head">
          <div>
            <h3>Drafted tests</h3>
            <span className="meta">{waiting.length} to decide on{x.stepsBefore ? tr(`. Each starts with the ${x.stepsBefore} steps you chose to follow first`) : ''}</span>
          </div>
          {canWrite && ai && <button disabled={!!busy} onClick={() => void journeys()}><Icon name="sparkle" /> {busy === 'ai' ? 'Drafting…' : 'Draft journeys with AI'}</button>}
        </div>
        {note && <p className="meta" role="status">{note}</p>}
        {error && <p className="error">{error}</p>}
        {waiting.length > 0 && canWrite && (
          <div className="explore-decide">
            <label className="check-line"><input type="checkbox" checked={ids.length === waiting.length} onChange={(e) => setPicked(new Set(e.target.checked ? waiting.map((d) => d.id) : []))} /> All</label>
            <span className="spacer" />
            <select aria-label="Add to a suite" value={suiteId} onChange={(e) => setSuiteId(e.target.value)}>
              <option value="">No suite</option>
              {suites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <button disabled={!!busy || !ids.length} onClick={() => void act('reject', async () => tr(`${(await api.rejectExplorationDrafts(projectKey, x.id, ids)).rejected} turned down.`))}>Turn down</button>
            <button className="primary" disabled={!!busy || !ids.length} onClick={() => void accept()}>{busy === 'accept' ? 'Adding…' : ids.length ? tr(`Add ${ids.length} test${ids.length === 1 ? '' : 's'}`) : 'Add tests'}</button>
          </div>
        )}
        <ul className="explore-drafts">
          {waiting.map((d) => (
            <li key={d.id}>
              {canWrite && <input type="checkbox" aria-label={d.title} checked={picked.has(d.id)} onChange={() => toggle(d.id)} />}
              <div>
                <button className="explore-title" aria-expanded={open === d.id} onClick={() => setOpen(open === d.id ? '' : d.id)}>
                  <span className={`twisty ${open === d.id ? 'open' : ''}`}><Icon name="chevron" /></span> <b>{d.title}</b>
                  {d.writtenBy === 'ai' && <span className="badge ai">AI</span>}
                </button>
                {open === d.id && (
                  <>
                    <p className="meta">{d.why}</p>
                    <ol>{d.steps.map((s, i) => <li key={i}>{s.action}{s.expected && <span className="meta">{s.expected}</span>}</li>)}</ol>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
        {!waiting.length && <p className="meta">You have decided on all of them.</p>}
        {decided.length > 0 && (
          <details className="explore-decided">
            <summary>{decided.length} decided</summary>
            <ul>{decided.map((d) => <li key={d.id}>{d.status === 'accepted' ? <><Icon name="check" /> <span className="mono">{d.caseRef}</span></> : <Icon name="close" />} {d.title}</li>)}</ul>
          </details>
        )}
      </section>
      <div>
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
        <section className="tile">
          <h3>{x.pages.length} page{x.pages.length === 1 ? '' : 's'} seen</h3>
          {x.pages.map((p) => (
            <div key={p.path} className="explore-page">
              <span className="mono">{p.path}</span>
              <span>{p.headings[0] || p.title}</span>
              <span className="meta">{p.links.length} link{p.links.length === 1 ? '' : 's'} · {p.buttons.length} button{p.buttons.length === 1 ? '' : 's'} · {p.forms.length} form{p.forms.length === 1 ? '' : 's'}</span>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}

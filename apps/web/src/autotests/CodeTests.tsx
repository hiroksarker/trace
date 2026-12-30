import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Api, CodeProject, CodeProjects, CodeTest, FoundProject } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { ConnectRunner } from './ConnectRunner';
import { errorOf, when } from './shared';

const TOOL = { playwright: 'Playwright', jest: 'Jest', vitest: 'Vitest', cypress: 'Cypress' };
/** As many as one run takes. */
const MOST = 500;

/** Tests that are already in people's code: pick git projects on this computer, see their tests, and run them. */
export function CodeTests({ api, projectKey, canRun, onOpenRun, onView }: { api: Api; projectKey: string; canRun: boolean; onOpenRun: (ref: string) => void; onView: (view: string, params?: Record<string, string>) => void }) {
  const [data, setData] = useState<CodeProjects | null>(null);
  const [tests, setTests] = useState<CodeTest[]>([]);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const [p, t] = await Promise.all([api.codeProjects(projectKey), api.codeTests(projectKey)]);
      setData(p);
      setTests(t);
      setError('');
    } catch (e) {
      setError(errorOf(e));
    }
  }, [api, projectKey]);
  useEffect(() => void load(), [load]);
  const choosing = canRun && (adding || data?.projects.length === 0);
  const reading = data?.projects.some((p) => p.status === 'waiting' || p.status === 'reading');
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), reading || choosing ? 2500 : 20_000);
    return () => clearInterval(t);
  }, [load, reading, choosing]);

  const words = find.trim().toLowerCase();
  const shown = useMemo(() => tests.filter((t) => !words || `${t.file} ${t.titles.join(' ')} ${t.caseRef ?? ''}`.toLowerCase().includes(words)), [tests, words]);
  if (!data) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;

  const chosen = tests.filter((t) => picked.has(t.id));
  const failed = tests.filter((t) => t.last[0]?.status === 'failed');
  const asleep = data.projects.filter((p) => !p.awake && (chosen.length ? chosen : tests).some((t) => t.projectId === p.id));
  const change = (ids: string[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) on ? next.add(id) : next.delete(id);
    setPicked(next);
  };
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(errorOf(e));
    } finally {
      setBusy(false);
    }
  };
  const run = (some: CodeTest[]) => act(async () => onOpenRun((await api.runCodeTests(projectKey, some.map((t) => t.id))).run));
  return (
    <div className="tm-page autotests">
      <div className="auto-bar">
        <p className="meta">Tests you already have in your code. A runner on your computer reads and runs them with the project’s own tools, and you watch them here. Your code stays where it is.</p>
        {canRun && !choosing && <button onClick={() => setAdding(true)}><Icon name="plus" /> Add git projects</button>}
      </div>
      {error && <p className="error">{error}</p>}
      {choosing && (
        <Choose
          api={api} data={data} busy={busy} onClose={data.projects.length ? () => setAdding(false) : undefined}
          onAdd={(picks) => act(async () => {
            setData(await api.addCodeProjects(projectKey, picks));
            setAdding(false);
          })}
        />
      )}
      {!data.projects.length && !canRun && <div className="empty-state"><h3>No git projects yet</h3><p>Someone who can manage test runs can add them.</p></div>}
      {tests.length > 0 && (
        <div className="code-tools">
          <input type="search" value={find} placeholder="Find a test or file" aria-label="Find a test or file" onChange={(e) => setFind(e.target.value)} />
          {canRun && failed.length > 0 && <button onClick={() => setPicked(new Set(failed.map((t) => t.id)))}>{tr(`Choose the ${failed.length} that failed`)}</button>}
          {picked.size > 0 && <button className="link" onClick={() => setPicked(new Set())}>Clear</button>}
          <span className="spacer" />
          {canRun && (
            <button className="primary" disabled={busy || (chosen.length || tests.length) > MOST} onClick={() => run(chosen.length ? chosen : tests)}>
              <Icon name="play" /> {chosen.length ? tr(`Run ${chosen.length} test${chosen.length === 1 ? '' : 's'}`) : tr(`Run all ${tests.length} tests`)}
            </button>
          )}
        </div>
      )}
      {canRun && (chosen.length || tests.length) > MOST && <p className="meta">{tr(`One run takes up to ${MOST} tests. Choose which ones.`)}</p>}
      {tests.length > 0 && asleep.length > 0 && (
        <p className="auto-banner"><Icon name="warn" /> <span>{tr(`The runner that has ${asleep.map((p) => p.name).join(', ')} is not connected. Its tests wait until it is started again.`)}</span></p>
      )}
      {data.projects.map((p) => (
        <Project
          key={p.id} p={p} tests={shown.filter((t) => t.projectId === p.id)} filtered={!!words} picked={picked} canRun={canRun} busy={busy} onPick={change} onOpenRun={onOpenRun}
          onRead={() => act(async () => setData(await api.readCodeProject(projectKey, p.id)))}
          onRemove={() => act(async () => {
            setData(await api.removeCodeProject(projectKey, p.id));
            await load();
          })}
          onExplore={() => onView('explore', { site: p.site ?? '' })} onPlan={() => onView('codeplan', { code: p.id })}
        />
      ))}
    </div>
  );
}

const Tools = ({ tools }: { tools: FoundProject['tools'] }) => <>{[...new Set(tools.map((t) => t.tool))].map((t) => <span key={t} className="code-tool">{TOOL[t]}</span>)}</>;

/** The git projects on the person's computer, to tick one or more. Without a runner there, how to start one. */
function Choose({ api, data, busy, onAdd, onClose }: { api: Api; data: CodeProjects; busy: boolean; onAdd: (picks: { runner: string; path: string }[]) => void; onClose?: () => void }) {
  const [picks, setPicks] = useState<Set<string>>(new Set());
  const [other, setOther] = useState(false);
  if (!data.runners.length || other) {
    return <ConnectRunner api={api} local awake={data.runners.map((r) => r.name)} onClose={other ? () => setOther(false) : onClose} />;
  }
  const all = data.runners.flatMap((r) => r.projects.map((p) => ({ ...p, runner: r.name, id: `${r.name}\n${p.path}` })));
  const chosen = all.filter((p) => picks.has(p.id));
  return (
    <section className="tile code-choose" aria-label={tr('Choose git projects')}>
      <div className="auto-head">
        <div>
          <h3>Which projects hold the tests?</h3>
          <span className="meta">Choose one or more. Their tests are read next, and nothing runs yet. Everyone who can manage test runs in this project can then run these tests on your computer.</span>
        </div>
        {onClose && <button className="link" onClick={onClose}>Close</button>}
      </div>
      {data.runners.map((r) => (
        <fieldset key={r.name}>
          <legend>{tr(`Git projects on ${r.name}`)}</legend>
          <div className="code-found">
            {[...r.projects].sort((a, b) => Number(!a.tools.length) - Number(!b.tools.length) || a.name.localeCompare(b.name)).map((p) => {
              const id = `${r.name}\n${p.path}`;
              return (
                <label key={p.path} className={`${p.added ? 'added' : ''} ${picks.has(id) ? 'on' : ''}`}>
                  <input
                    type="checkbox" checked={p.added || picks.has(id)} disabled={p.added}
                    onChange={(e) => {
                      const next = new Set(picks);
                      e.target.checked ? next.add(id) : next.delete(id);
                      setPicks(next);
                    }}
                  />
                  <span>
                    <b>{p.name}</b> {p.branch && <span className="meta"><Icon name="branch" /> {p.branch}</span>}
                    <span className="meta mono">{p.path}</span>
                  </span>
                  <span className="code-tags">{p.added ? <span className="meta">Added</span> : p.tools.length ? <Tools tools={p.tools} /> : <span className="meta">No tests found</span>}</span>
                </label>
              );
            })}
            {!r.projects.length && <p className="meta">There is no git project in the folder this runner was given.</p>}
          </div>
        </fieldset>
      ))}
      <div className="auto-actions">
        <button className="primary" disabled={busy || !chosen.length} onClick={() => onAdd(chosen.map(({ runner, path }) => ({ runner, path })))}>
          {chosen.length > 1 ? tr(`Add ${chosen.length} projects`) : 'Add project'}
        </button>
        <button className="link" onClick={() => setOther(true)}>Use another folder or computer</button>
      </div>
    </section>
  );
}

function Project({ p, tests, filtered, picked, canRun, busy, onPick, onRead, onRemove, onOpenRun, onExplore, onPlan }: {
  p: CodeProject; tests: CodeTest[]; filtered: boolean; picked: Set<string>; canRun: boolean; busy: boolean;
  onPick: (ids: string[], on: boolean) => void; onRead: () => void; onRemove: () => void; onOpenRun: (ref: string) => void; onExplore: () => void; onPlan: () => void;
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [sure, setSure] = useState(false);
  const files = [...new Set(tests.map((t) => t.file))];
  const reading = p.status === 'waiting' || p.status === 'reading';
  if (filtered && !tests.length) return null;
  return (
    <section className="tile code-project" aria-label={p.name}>
      <div className="auto-head">
        {canRun && tests.length > 0 && <Tick label={tr(`All tests in ${p.name}`)} ids={tests.map((t) => t.id)} picked={picked} onPick={onPick} />}
        <div>
          <h3>{p.name} <Tools tools={p.tools} /></h3>
          <span className="meta code-about">
            {p.branch && <span><Icon name="branch" /> {p.branch}</span>}
            <span><i className={`auto-dot ${p.awake ? 'on' : ''}`} /> {p.mine ? p.runner : tr(`${p.runner} (${p.owner})`)}</span>
            {p.path && <span className="mono">{p.path}</span>}
          </span>
        </div>
        <span className="auto-last">
          {reading
            ? <span className="code-reading">{p.awake ? <><span className="auto-spin" /> Reading the tests…</> : 'Waits for its runner'}</span>
            : <span>{tr(`${p.tests} test${p.tests === 1 ? '' : 's'}`)}</span>}
          {!reading && p.readAt && <span className="meta">{tr(`Read ${when(p.readAt)}`)}</span>}
        </span>
        <button onClick={onPlan}><Icon name="roadmap" /> {p.plan ? tr(`Test plan · ${p.planned}`) : 'Make a test plan'}</button>
        {canRun && (
          <span className="auto-actions">
            <button className="icon-btn" aria-label={tr(`Read ${p.name} again`)} title="Read the tests again" disabled={busy || reading} onClick={onRead}><Icon name="refresh" /></button>
            <button className="icon-btn" aria-label={tr(`Take ${p.name} out`)} title="Take it out" disabled={busy} onClick={() => setSure(true)}><Icon name="trash" /></button>
          </span>
        )}
      </div>
      {sure && (
        <p className="code-sure">Take {p.name} out of this project? Its test cases and results stay. <button onClick={onRemove} disabled={busy}>Take it out</button> <button className="link" onClick={() => setSure(false)}>Keep it</button></p>
      )}
      {p.problems.map((x) => <p key={x} className="code-problem"><Icon name="warn" /> {x}</p>)}
      {p.status === 'ready' && !p.tests && (
        <div className="code-none">
          <b>No tests in this code yet</b>
          <p className="meta">Trace can make them. From the code it reads which pages, forms, rules and messages there are, and plans tests with a goal and steps. Or a runner walks through the running app and drafts tests from what it sees.</p>
          <span className="auto-actions">
            <button className="primary" onClick={onPlan}><Icon name="roadmap" /> Plan tests from the code</button>
            <button onClick={onExplore}><Icon name="globe" /> Look at the running app</button>
          </span>
        </div>
      )}
      {files.map((f) => {
        const mine = tests.filter((t) => t.file === f);
        const open = filtered || !closed.has(f);
        return (
          <div key={f} className="code-file">
            <div className="code-file-head">
              {canRun && <Tick label={tr(`All tests in ${f}`)} ids={mine.map((t) => t.id)} picked={picked} onPick={onPick} />}
              <button
                aria-expanded={open}
                onClick={() => {
                  const next = new Set(closed);
                  open ? next.add(f) : next.delete(f);
                  setClosed(next);
                }}
              >
                <span className="mono">{f}</span> <span className="meta">{mine.length}</span>
              </button>
            </div>
            {open && (
              <ul>
                {mine.map((t) => (
                  <li key={t.id}>
                    <label>
                      {canRun && <input type="checkbox" checked={picked.has(t.id)} onChange={(e) => onPick([t.id], e.target.checked)} />}
                      <span>{t.titles.length > 1 && <span className="meta">{t.titles.slice(0, -1).join(' › ')} › </span>}{t.titles.at(-1)}{t.variant && <span className="code-tool">{t.variant}</span>}</span>
                    </label>
                    {t.caseRef && <span className="meta mono">{t.caseRef}</span>}
                    <Past last={t.last} onOpenRun={onOpenRun} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}

function Tick({ label, ids, picked, onPick }: { label: string; ids: string[]; picked: Set<string>; onPick: (ids: string[], on: boolean) => void }) {
  const n = ids.filter((id) => picked.has(id)).length;
  return <input type="checkbox" aria-label={label} checked={n === ids.length} ref={(e) => void (e && (e.indeterminate = n > 0 && n < ids.length))} onChange={() => onPick(ids, n < ids.length)} />;
}

const WORD: Record<string, string> = { passed: tr('Passed'), failed: tr('Failed'), blocked: tr('Blocked'), skipped: tr('Skipped'), untested: tr('Waiting') };

/** How it went, oldest first, and the last one in words. */
function Past({ last, onOpenRun }: { last: CodeTest['last']; onOpenRun: (ref: string) => void }) {
  if (!last.length) return <span className="meta code-past">Not run yet</span>;
  return (
    <span className="code-past">
      <span className="run-marks">
        {[...last].reverse().map((l) => (
          <button key={l.run} className={`run-mark ${l.status === 'untested' || l.status === 'skipped' ? 'waiting' : l.status}`} title={`${l.run}: ${WORD[l.status] ?? l.status}`} aria-label={`${l.run}: ${WORD[l.status] ?? l.status}`} onClick={() => onOpenRun(l.run)} />
        ))}
      </span>
      <button className={`link code-last ${last[0].status}`} onClick={() => onOpenRun(last[0].run)}>{WORD[last[0].status] ?? last[0].status}</button>
    </span>
  );
}

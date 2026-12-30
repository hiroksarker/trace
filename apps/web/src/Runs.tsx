import { tr } from './i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserResults, BrowserRunStart } from './BrowserRun';
import { TestPicks } from './TestPicks';
import { AddTestPlan, PlanView } from './RunPlans';
import { Icon } from './icons';
import { AddTestRun, StatusBar, TestRunView } from './TestRun';
import type { AiSettings, Api, Cause, RunDetail, RunPlan, RunRow, TriageGroup, TriageReport } from './api';

const CAUSE: Record<Cause, { label: string; hint: string }> = {
  product_bug: { label: tr('Product bug'), hint: tr('The product does not do what the test checks') },
  test_bug: { label: tr('Test bug'), hint: tr('The test, its data or its setup is wrong') },
  environment: { label: tr('Environment'), hint: tr('Infrastructure, network or a dependency failed') },
  flaky: { label: tr('Flaky'), hint: tr('Passes and fails without a change') },
};

function Group({
  group,
  onFile,
  onOpen,
}: {
  group: TriageGroup;
  onFile: (title: string) => Promise<void>;
  onOpen: (ref: string) => void;
}) {
  const [title, setTitle] = useState(group.draft.title);
  const [busy, setBusy] = useState(false);
  const cause = CAUSE[group.cause];
  const filed = group.filedRef && group.filedRef !== 'filing' ? group.filedRef : null;
  return (
    <article className={`group cause-${group.cause}`}>
      <div className="group-head">
        <span className="cause" title={cause.hint}>
          <i /> {cause.label}
        </span>
        <span className="badge">{group.confidence} confidence</span>
        {group.aiReviewed && <span className="badge ai">reviewed by AI</span>}
        <span className="spacer" />
        <span className="meta">
          {group.results.length} {group.results.length === 1 ? 'test' : 'tests'}
        </span>
      </div>
      <p className="reason">{group.reason}</p>
      <ul className="failures">
        {group.results.map((r) => (
          <li key={r.caseRef}>
            <span className="mono">{r.caseRef}</span> {r.title}
            {r.passedBefore && <span className="badge">passed last run</span>}
            {r.flips >= 3 && <span className="badge">flipped {r.flips}×</span>}
            {r.message && <div className="message mono">{r.message.split('\n')[0]}</div>}
          </li>
        ))}
      </ul>
      {filed ? (
        <p className="filed">
          Filed as{' '}
          <button className="link" onClick={() => onOpen(filed)}>
            {filed}
          </button>
        </p>
      ) : (
        <div className="file-row">
          <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title to file" />
          <button
            className="primary"
            disabled={busy || !title.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                await onFile(title.trim());
              } finally {
                setBusy(false);
              }
            }}
          >
            {group.cause === 'product_bug' ? `File ${group.draft.severity} bug` : 'File task'}
          </button>
        </div>
      )}
    </article>
  );
}

const SOURCE_BADGE: Record<string, [string, string, string]> = {
  ci: ['CI', '', tr('Results uploaded by a CI pipeline')],
  testrail: [tr('TestRail'), 'tr', tr('Brought in from TestRail')],
  browser: [tr('Browser'), 'br', tr('Plain-English cases followed by a browser runner')],
};

/** A test plan in the run list, with its runs under it, as TestRail lists plans. */
function PlanLines({ p, selected, onPick }: { p: RunPlan; selected: string; onPick: (ref: string) => void }) {
  return (
    <>
      <tr className={`plan-line ${selected === p.ref ? 'selected' : ''}`} onClick={() => onPick(p.ref)}>
        <td>
          <div>
            <span className="badge plan-badge" title="A test plan groups several runs">Plan</span> <span className="mono">{p.ref}</span> {p.name}
          </div>
          <StatusBar c={p} />
          <div className="meta">
            {p.runs.length} runs · {p.passed} passed · {p.failed} failed · {p.untested} untested
            {p.milestone ? ` · ${p.milestone}` : ''}
          </div>
        </td>
      </tr>
      {p.runs.map((r) => (
        <RunLine key={r.ref} r={r} selected={selected === r.ref} onPick={() => onPick(r.ref)} nested />
      ))}
    </>
  );
}

function RunLine({ r, selected, onPick, nested }: { r: RunRow; selected: boolean; onPick: () => void; nested?: boolean }) {
  const badge = SOURCE_BADGE[r.source];
  return (
    <tr className={`${selected ? 'selected' : ''} ${nested ? 'nested' : ''}`} onClick={onPick}>
      <td>
        <div>
          <span className="mono">{r.ref}</span> {r.name}
          {badge && <span className={`badge ${badge[1]}`} title={badge[2]}>{badge[0]}</span>}
        </div>
        <StatusBar c={r} />
        <div className="meta">
          {r.passed} passed · {r.failed} failed · {r.untested} untested
          {r.milestone ? ` · ${r.milestone}` : ''}
        </div>
      </td>
    </tr>
  );
}

/** TestRail's "Test Runs & Results": open runs, then completed ones, and the run you pick. */
export function Runs({
  api, projectKey, onOpen, initialRun, canAdd = true, me,
}: { me?: string; api: Api; projectKey: string; onOpen: (ref: string) => void; initialRun?: string; canAdd?: boolean }) {
  const [lists, setLists] = useState<{ open: RunRow[]; completed: RunRow[]; plans: RunPlan[] }>({ open: [], completed: [], plans: [] });
  const [addingPlan, setAddingPlan] = useState(false);
  const isPlan = (ref: string) => /-PLAN-\d+$/i.test(ref);
  const runs = [...lists.open, ...lists.completed];
  const [selected, setSelected] = useState(initialRun ?? '');
  const [run, setRun] = useState<RunDetail | null>(null);
  const [report, setReport] = useState<TriageReport | null>(null);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  /** The open run takes the whole page, without the list of runs beside it. */
  const [wide, setWide] = useState(false);

  const loadRuns = useCallback(async () => {
    const l = await api.testRuns(projectKey);
    setLists({ ...l, plans: l.plans ?? [] });
    setSelected((s) => s || l.plans?.find((p) => p.open)?.ref || l.open[0]?.ref || l.completed[0]?.ref || '');
  }, [api, projectKey]);

  useEffect(() => {
    loadRuns().catch((e) => setError(e.message));
    api.aiSettings().then(setAi, () => setAi(null));
  }, [loadRuns]);

  useEffect(() => {
    if (!selected) return;
    setReport(null);
    if (isPlan(selected)) {
      setRun(null);
      return;
    }
    api.run(selected).then(setRun, (e) => setError(e.message));
    api.triage(selected).then(setReport, () => setReport(null)); // 404 until triaged
  }, [api, selected]);

  // A browser run fills in as runners report; check back until it's done.
  useEffect(() => {
    if (run?.source !== 'browser' || run.completed_at || run.ref !== selected) return;
    const t = setInterval(() => {
      api.run(selected).then(setRun, () => {});
      loadRuns().catch(() => {});
    }, 2000);
    return () => clearInterval(t);
  }, [api, run, selected, loadRuns]);

  const triage = async (useAi: boolean) => {
    setBusy(useAi ? 'ai' : 'rules');
    setError('');
    try {
      setReport(await api.runTriage(selected, useAi));
      loadRuns();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  // Someone sent here to see a run gets to it at once, past the ways to start another.
  const detail = useRef<HTMLElement>(null);
  const arrived = !!initialRun && run?.ref === initialRun && run.source === 'browser';
  useEffect(() => {
    if (arrived) detail.current?.scrollIntoView({ block: 'start' });
  }, [arrived]);

  const failed = run?.results.filter((r) => r.status === 'failed') ?? [];
  return (
    <>
      <div className="runs-bar">
        <span className="meta">Run tests by hand as in TestRail, or bring in results from your CI pipeline and the browser runner.</span>
        <span className="spacer" />
        {canAdd && (
          <>
            <button onClick={() => (setAddingPlan(!addingPlan), setAdding(false))}>+ Add test plan</button>
            <button className="primary" onClick={() => (setAdding(!adding), setAddingPlan(false))}>
              + Add test run
            </button>
          </>
        )}
      </div>
      {addingPlan && (
        <AddTestPlan
          api={api}
          projectKey={projectKey}
          onCancel={() => setAddingPlan(false)}
          onCreated={(ref) => {
            setAddingPlan(false);
            loadRuns();
            setSelected(ref);
          }}
        />
      )}
      {adding && (
        <AddTestRun
          api={api}
          projectKey={projectKey}
          onCancel={() => setAdding(false)}
          onCreated={(ref) => {
            setAdding(false);
            loadRuns();
            setSelected(ref);
          }}
        />
      )}
      {!wide && <>
      <BrowserRunStart
        api={api}
        projectKey={projectKey}
        onRun={(ref) => {
          loadRuns();
          setSelected(ref);
        }}
      />
      <TestPicks
        api={api}
        projectKey={projectKey}
        onRun={(ref) => {
          loadRuns();
          setSelected(ref);
        }}
      />
      </>}
      <div className={wide ? 'runs wide' : 'runs'}>
        <section className="tile run-list" hidden={wide}>
          <h3>
            Open <span className="count">{lists.open.length}</span>
          </h3>
          <table className="results compact">
            <tbody>
              {lists.plans
                .filter((p) => p.open)
                .map((p) => (
                  <PlanLines key={p.ref} p={{ ...p, runs: p.runs.filter((r) => r.open) }} selected={selected} onPick={setSelected} />
                ))}
              {lists.open
                .filter((r) => !r.plan)
                .map((r) => (
                  <RunLine key={r.ref} r={r} selected={r.ref === selected} onPick={() => setSelected(r.ref)} />
                ))}
            </tbody>
          </table>
          {!lists.open.length && <p className="meta">No open runs. Add one to start testing.</p>}
          <h3>
            Completed <span className="count">{lists.completed.length}</span>
          </h3>
          <table className="results compact">
            <tbody>
              {lists.plans
                .filter((p) => !p.open)
                .map((p) => (
                  <PlanLines key={p.ref} p={p} selected={selected} onPick={setSelected} />
                ))}
              {lists.completed
                .filter((r) => !r.plan || lists.plans.some((p) => p.ref === r.plan && p.open))
                .map((r) => (
                  <RunLine key={r.ref} r={r} selected={r.ref === selected} onPick={() => setSelected(r.ref)} />
                ))}
            </tbody>
          </table>
        </section>

        <section className="tile run-detail" ref={detail}>
          {(wide || (run && !isPlan(selected))) && (
            <button className="ti-wide link" aria-pressed={wide} onClick={() => setWide(!wide)}>
              <Icon name={wide ? 'shrink' : 'expand'} /> {wide ? 'Show all runs' : 'Focus on this run'}
            </button>
          )}
          {isPlan(selected) && (
            <PlanView key={selected} api={api} planRef={selected} onOpenRun={setSelected} onListChanged={() => loadRuns().catch(() => {})} canManage={canAdd} />
          )}
          {run && !isPlan(selected) && (
            <>
              <TestRunView
                api={api}
                run={run}
                onRun={setRun}
                onOpen={onOpen}
                onListChanged={() => loadRuns().catch(() => {})}
                onOpenRun={setSelected}
                onOpenPlan={setSelected}
                canManage={canAdd}
                me={me}
                after={<>
                {failed.length > 0 && (
                  <div className="triage-box">
                    <h4>Failure triage</h4>
                    <div className="actions">
                      <button disabled={!!busy} onClick={() => triage(false)}>
                        {busy === 'rules' ? 'Grouping…' : report ? 'Triage again' : 'Group failures by cause'}
                      </button>
                      {ai?.configured && (
                        <button disabled={!!busy} title={`Optional: uses your workspace's ${ai.model}`} onClick={() => triage(true)}>
                          {busy === 'ai' ? 'Asking Claude…' : 'Review with AI (optional)'}
                        </button>
                      )}
                    </div>
                    {error && <p className="error">{error}</p>}
                  </div>
                )}

                {report && (
                  <>
                    {report.summary && <p className="summary">{report.summary}</p>}
                    <p className="meta">
                      {report.groups.length} {report.groups.length === 1 ? 'group' : 'groups'} from {report.failed} failures ·
                      triaged by {report.triagedBy}
                      {report.model ? ` with ${report.model}` : ' with rules'}
                    </p>
                    {report.groups.map((g) => (
                      <Group
                        key={`${report.triagedAt}-${g.id}`}
                        group={g}
                        onOpen={onOpen}
                        onFile={async (title) => {
                          try {
                            const { filed } = await api.fileGroup(selected, g.id, title);
                            setReport({
                              ...report,
                              groups: report.groups.map((x) => (x.id === g.id ? { ...x, filedRef: filed.ref } : x)),
                            });
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      />
                    ))}
                  </>
                )}
                </>}
                show={run.source === 'browser' && <BrowserResults key={run.ref} api={api} run={run} onOpenRun={setSelected} />}
              />
            </>
          )}
          {!runs.length && <p className="meta">No runs yet. Start one from the CLI, the API or a CI upload.</p>}
        </section>
      </div>
    </>
  );
}

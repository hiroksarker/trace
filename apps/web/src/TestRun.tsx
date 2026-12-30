import { locale, tr } from './i18n';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Api, FeatureNode, Insight, Member, Milestone, ResultStatus, ResultStatusDef, RunDetail, RunTest, StatusCounts, TestFirst } from './api';
import { ItemSearch } from './ItemSearch';
import { Icon } from './icons';
import { fill, nextRow } from './tests/repeat';
import { FolderList } from './test-insights/FolderList';
import { ActivityTab, DefectsTab, ProgressTab, Tabs } from './test-insights/Insights';
import { beside, filtered, flat, folders, isLeft, nextTest, RESULT_KEYS, type RunTestRow } from './test-insights/order';
import { reason } from './test-insights/words';
import './tests/repeat.css';
import './test-insights/insights.css';

/** Someone writing in a field, or in a dialog, isn't pressing a shortcut. */
const pressed = (e: KeyboardEvent) =>
  !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector('.modal-back, .palette-back')
  && !(e.target instanceof HTMLElement && e.target.closest('input:not([type=checkbox], [type=radio]), textarea, select, [contenteditable]'));

/** TestRail's statuses, in TestRail's order and colours. */
export const STATUS: Record<ResultStatus, { label: string; color: string }> = {
  passed: { label: tr('Passed'), color: '#18864b' },
  blocked: { label: tr('Blocked'), color: '#69707d' },
  retest: { label: tr('Retest'), color: '#c27c0e' },
  failed: { label: tr('Failed'), color: '#d0362f' },
  untested: { label: tr('Untested'), color: 'var(--untested)' },
  skipped: { label: tr('Skipped'), color: 'light-dark(#9fb3c8, #4a5d72)' },
};
const MANUAL: StatusChoice[] = ['passed', 'blocked', 'retest', 'failed'];

const customOf = (id: string | null | undefined, statuses: ResultStatusDef[]) => {
  const st = id ? statuses.find((x) => x.id === id) : undefined;
  return st ? { name: st.name, color: st.color } : null;
};
const SOURCE: Record<string, string> = { manual: tr('Manual'), ci: 'CI pipeline', testrail: tr('TestRail'), browser: tr('Browser runner') };

export function StatusPill({ status, custom }: { status: string; custom?: { name: string; color: string } | null }) {
  const s = custom ? { label: tr(custom.name), color: custom.color } : STATUS[status as ResultStatus] ?? STATUS.untested;
  return (
    <span className={`status-pill s-${status}`} style={{ background: s.color }} title={custom ? `Counts as ${STATUS[status as ResultStatus]?.label ?? status}` : undefined}>
      {s.label}
    </span>
  );
}

/** The project key of a run, test or plan ref: SHOP for SHOP-RUN-4. */
export const projectOf = (ref: string) => ref.split('-')[0];

/** A status choice: a built-in status, or `c:<id>` for one of the project's own. */
export type StatusChoice = ResultStatus | `c:${string}`;

export function choiceBody(choice: StatusChoice, statuses: ResultStatusDef[]): { status: ResultStatus; customStatusId?: string } {
  if (!choice.startsWith('c:')) return { status: choice as ResultStatus };
  const st = statuses.find((x) => `c:${x.id}` === choice);
  return { status: (st?.counts_as ?? 'passed') as ResultStatus, customStatusId: st?.id };
}

export function choiceLook(choice: StatusChoice, statuses: ResultStatusDef[]) {
  if (!choice.startsWith('c:')) return STATUS[choice as ResultStatus] ?? STATUS.untested;
  const st = statuses.find((x) => `c:${x.id}` === choice);
  return st ? { label: st.name, color: st.color } : STATUS.untested;
}

/** A small pie of a run's statuses, as TestRail's run chart. */
export function StatusPie({ parts, size = 120 }: { parts: { value: number; color: string; label: string }[]; size?: number }) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  const r = size / 2 - 4;
  const c = size / 2;
  let angle = -Math.PI / 2;
  const shown = parts.filter((p) => p.value > 0);
  return (
    <svg className="status-pie" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img"
      aria-label={shown.map((p) => `${p.value} ${p.label}`).join(', ') || 'No tests'}>
      {!total && <circle cx={c} cy={c} r={r} fill="var(--untested)" />}
      {shown.length === 1 && <circle cx={c} cy={c} r={r} fill={shown[0].color} />}
      {shown.length > 1 &&
        shown.map((p) => {
          const a0 = angle;
          const a1 = angle + (p.value / total) * Math.PI * 2;
          angle = a1;
          const large = a1 - a0 > Math.PI ? 1 : 0;
          const d = `M ${c} ${c} L ${c + r * Math.cos(a0)} ${c + r * Math.sin(a0)} A ${r} ${r} 0 ${large} 1 ${c + r * Math.cos(a1)} ${c + r * Math.sin(a1)} Z`;
          return <path key={p.label} d={d} fill={p.color} stroke="var(--surface, #fff)" strokeWidth={1} />;
        })}
    </svg>
  );
}

const minutes = (ms: number | null | undefined) => (ms ? (ms >= 60000 ? `${Math.round(ms / 60000)}m` : `${Math.max(1, Math.round(ms / 1000))}s`) : '');

/** A thin progress bar in TestRail's colours, for a run or milestone in a list. */
export function StatusBar({ c, wide }: { c: StatusCounts; wide?: boolean }) {
  const order: ResultStatus[] = ['passed', 'blocked', 'retest', 'failed', 'skipped', 'untested'];
  const total = c.total || 1;
  const pct = Math.round((c.passed / total) * 100);
  return (
    <div className={`status-bar ${wide ? 'wide' : ''}`} title={order.map((s) => `${c[s]} ${STATUS[s].label.toLowerCase()}`).join(', ')}>
      <div className="bar">
        {order.map((s) => (c[s] ? <div key={s} style={{ width: `${(c[s] / total) * 100}%`, background: STATUS[s].color }} /> : null))}
      </div>
      <span className="pct">{pct}%</span>
    </div>
  );
}

/** The run's numbers, as TestRail's run header: a pie, % passed, a count per status and a bar. */
function RunStats({ run, statuses }: { run: RunDetail; statuses: ResultStatusDef[] }) {
  const total = run.results.length || 1;
  const order: ResultStatus[] = ['passed', 'blocked', 'retest', 'failed', 'untested', 'skipped'];
  const passed = run.summary.passed ?? 0;
  const done = run.results.filter((r) => r.status !== 'untested').length;
  const used = statuses.filter((st) => run.custom?.[st.id]);
  return (
    <div className="run-stats with-pie">
      <StatusPie parts={order.map((s) => ({ value: run.summary[s] ?? 0, color: STATUS[s].color, label: STATUS[s].label }))} size={112} />
      <div className="big">
        <b>{Math.round((passed / total) * 100)}%</b>
        <span className="meta">passed</span>
        <span className="meta">
          {done} of {run.results.length} tested
        </span>
      </div>
      <div className="legend">
        {order
          .filter((s) => s !== 'skipped' || run.summary.skipped)
          .map((s) => (
            <div key={s} className="legend-row">
              <i style={{ background: STATUS[s].color }} />
              <span>{STATUS[s].label}</span>
              <b>{run.summary[s] ?? 0}</b>
              <span className="meta">{Math.round(((run.summary[s] ?? 0) / total) * 100)}%</span>
            </div>
          ))}
        {used.map((st) => (
          <div key={st.id} className="legend-row custom" title={`Counted as ${STATUS[st.counts_as].label.toLowerCase()}`}>
            <i style={{ background: st.color }} />
            <span>
              {tr(st.name)} <span className="meta">({STATUS[st.counts_as].label.toLowerCase()})</span>
            </span>
            <b>{run.custom?.[st.id] ?? 0}</b>
          </div>
        ))}
      </div>
      <div className="run-bar" aria-hidden="true">
        {order.map((s) =>
          run.summary[s] ? <div key={s} style={{ width: `${(run.summary[s] / total) * 100}%`, background: STATUS[s].color }} /> : null,
        )}
      </div>
    </div>
  );
}

/** One test in a run: steps, Add Result (status, comment, elapsed), its results here and in other runs. */
function TestPanel({
  api,
  run,
  caseRef,
  members,
  statuses,
  onSaved,
  onOpen,
  onDone,
}: {
  api: Api;
  run: RunDetail;
  caseRef: string;
  members: Member[];
  statuses: ResultStatusDef[];
  onSaved: (r: RunDetail) => void;
  onOpen: (ref: string) => void;
  /** This test has its result and the tester wants the next one. */
  onDone: (caseRef: string, choice: StatusChoice) => void;
}) {
  const [t, setT] = useState<RunTest | null>(null);
  const [status, setStatus] = useState<StatusChoice>('passed');
  const [comment, setComment] = useState('');
  const [elapsed, setElapsed] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The row of test data being tested; null gives the whole test one result.
  const [dataRow, setDataRow] = useState<number | null>(null);
  const row = run.results.find((r) => r.caseRef === caseRef);

  // The answer for a test the tester has left by now is dropped.
  const current = useRef(caseRef);
  current.current = caseRef;
  const load = (after?: number) =>
    api.runTest(run.ref, caseRef).then((next) => {
      if (current.current !== caseRef) return;
      setT(next);
      if (after === undefined) setDataRow(next.rows.length ? (nextRow(next.rows, -1) ?? 0) : null);
      else setDataRow(nextRow(next.rows, after) ?? after);
    }, (e) => setError(e.message));
  useEffect(() => {
    setT(null);
    setComment('');
    setElapsed('');
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, run.ref, caseRef]);

  const save = async (choice: StatusChoice, next: boolean) => {
    setBusy(true);
    setError('');
    try {
      const mins = Number(elapsed);
      if (dataRow !== null) {
        const more = nextRow(t!.rows, dataRow) !== null;
        const saved = await api.addRowResult(run.ref, caseRef, dataRow, { status: choice as ResultStatus, message: comment.trim() || undefined });
        setComment('');
        setStatus('passed');
        onSaved(saved);
        if (next && !more) onDone(caseRef, choice);
        else await load(dataRow);
        return;
      }
      const updated = await api.addResult(run.ref, {
        caseRef,
        ...choiceBody(choice, statuses),
        message: comment.trim() || undefined,
        durationMs: elapsed.trim() && mins > 0 ? Math.round(mins * 60000) : undefined,
      });
      setComment('');
      setElapsed('');
      setStatus('passed');
      onSaved(updated);
      if (next) onDone(caseRef, choice);
      else await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // One key gives the test on screen its result. A run by a browser runner has its own.
  useEffect(() => {
    if (!t || busy || run.closed || run.source === 'browser') return;
    const key = (e: KeyboardEvent) => {
      const choice = RESULT_KEYS[e.key.toLowerCase()];
      if (!choice || e.repeat || !pressed(e)) return;
      e.preventDefault();
      void save(choice, true);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  if (!t) return error ? <p className="error">{error}</p> : <p className="meta">Loading {caseRef}…</p>;

  const cells = dataRow === null ? [] : (t.rows.find((r) => r.position === dataRow)?.cells ?? []);
  const own = dataRow === null ? statuses.filter((x) => x.active).map((x) => `c:${x.id}` as StatusChoice) : [];
  const pickRow = (n: number | null) => (setDataRow(n), setStatus('passed'), setComment(''));

  return (
    <section className="test-panel">
      <div className="test-head">
        <span className="mono">{t.case.ref}</span>
        <h3>{t.case.title}</h3>
        <span className="spacer" />
        <StatusPill status={t.result.status} custom={customOf(row?.custom_status_id, statuses)} />
      </div>
      <div className="meta">
        <Icon name="folder" /> {t.case.feature || tr('(No feature)')}
        {t.case.items.length > 0 && (
          <>
            {' '}
            · tests{' '}
            {t.case.items.map((i, n) => (
              <span key={i.ref}>
                {n > 0 && ', '}
                <button className="link mono" onClick={() => onOpen(i.ref)}>
                  {i.ref}
                </button>
              </span>
            ))}
          </>
        )}
      </div>
      <label className="assign-row">
        Assigned to
        <select
          value={row?.assigned_to ?? ''}
          disabled={run.closed}
          onChange={async (e) => {
            try {
              onSaved(await api.assignTests(run.ref, e.target.value || null, [caseRef]));
            } catch (err) {
              setError((err as Error).message);
            }
          }}
        >
          <option value="">Nobody</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name || m.email}
            </option>
          ))}
        </select>
      </label>
      {t.case.preconditions && (
        <>
          <h5>Preconditions</h5>
          <p>{fill(t.case.preconditions, cells)}</p>
        </>
      )}
      {t.rows.length > 0 && (
        <>
          <h5>Test data</h5>
          <div className="data-scroll">
            <table className="data-view pickable">
              <thead><tr><th>#</th>{t.rows[0].cells.map(([name]) => <th key={name}>{name}</th>)}<th>Result</th></tr></thead>
              <tbody>
                {t.rows.map((r) => (
                  <tr key={r.position} className={dataRow === r.position ? 'on' : ''} onClick={() => pickRow(r.position)}>
                    <td className="num"><button className="row-pick" aria-pressed={dataRow === r.position} aria-label={`Test row ${r.position + 1}`}>{r.position + 1}</button></td>
                    {r.cells.map(([name, v]) => <td key={name}>{v}</td>)}
                    <td><StatusPill status={r.status} />{r.message && <div className="row-note">{r.message}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {t.case.template === 'text' && (
        <>
          <h5>Steps</h5>
          <p className="prewrap">{fill(t.case.steps_text, cells)}</p>
          <h5>Expected result</h5>
          <p className="prewrap">{fill(t.case.expected_text, cells)}</p>
        </>
      )}
      {t.case.steps.length > 0 && (
        <table className="steps-view">
          <thead>
            <tr>
              <th>#</th>
              <th>Step</th>
              <th>Expected result</th>
            </tr>
          </thead>
          <tbody>
            {t.case.steps.map((s, i) => (
              <tr key={i}>
                <td className="num">{i + 1}</td>
                <td>
                  {fill(s.action, cells)}
                  {s.data && <div className="meta mono-ish">{fill(s.data, cells)}</div>}
                </td>
                <td>{fill(s.expected ?? '', cells)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {!run.closed ? (
        <div className="add-result">
          <h5>{dataRow === null ? 'Add result' : `Add result for row ${dataRow + 1}`}</h5>
          {t.rows.length > 0 && (
            <p className="meta">
              {dataRow === null ? 'This gives every row the same result. ' : 'The test passes when every row has. '}
              <button className="link" onClick={() => pickRow(dataRow === null ? (nextRow(t.rows, -1) ?? 0) : null)}>
                {dataRow === null ? 'Test row by row' : 'Give every row one result'}
              </button>
            </p>
          )}
          <div className="status-choices" role="radiogroup" aria-label="Status">
            {[...MANUAL, ...own].map((s) => {
              const look = choiceLook(s, statuses);
              return (
                <button
                  key={s}
                  role="radio"
                  aria-checked={status === s}
                  className={`status-choice ${status === s ? 'on' : ''}`}
                  style={status === s ? { background: look.color, borderColor: look.color } : { borderColor: look.color, color: look.color }}
                  onClick={() => setStatus(s)}
                >
                  {look.label}
                </button>
              );
            })}
          </div>
          <textarea placeholder="Comment: what you saw, build, data used" value={comment} onChange={(e) => setComment(e.target.value)} rows={3}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !busy) (e.preventDefault(), void save(status, true));
            }}
          />
          <div className="form-row">
            {dataRow === null && (
              <label>
                Elapsed (minutes)
                <input value={elapsed} inputMode="decimal" placeholder="5" onChange={(e) => setElapsed(e.target.value)} />
              </label>
            )}
            <span className="spacer" />
            <button disabled={busy} onClick={() => save(status, false)}>
              Add result
            </button>
            <button className="primary" disabled={busy} title="Ctrl or ⌘ and Enter in the comment" onClick={() => save(status, true)}>
              {busy ? 'Saving…' : 'Add and go to next'}
            </button>
          </div>
        </div>
      ) : (
        <p className="meta">This run is closed, so its results can't change.</p>
      )}
      {row?.status === 'failed' && (
        <p className="defect-row">
          {row.defect ? (
            <>
              Bug filed:{' '}
              <button className="link mono" onClick={() => onOpen(row.defect!)}>
                {row.defect}
              </button>
            </>
          ) : (
            <button
              onClick={async () => {
                try {
                  const bug = await api.fileDefect(run.ref, caseRef);
                  onSaved(await api.run(run.ref));
                  onOpen(bug.ref);
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <Icon name="bug" /> File a bug from this failure
            </button>
          )}
        </p>
      )}
      {error && <p className="error">{error}</p>}

      <h5>Results in this run</h5>
      <ul className="result-history">
        {t.results.map((r, i) => (
          <li key={i}>
            <StatusPill status={r.status} />
            <div>
              <div className="meta">
                {r.by} · {new Date(r.at).toLocaleString(locale)}
                {r.durationMs ? ` · ${minutes(r.durationMs)}` : ''}
              </div>
              {r.row && <div className="meta">{r.row}</div>}
              {r.message && <div className="comment">{r.message}</div>}
            </div>
          </li>
        ))}
        {!t.results.length && t.result.status !== 'untested' && (
          <li>
            <StatusPill status={t.result.status} />
            <div>
              <div className="meta">{t.result.recorded_by ?? 'imported'}</div>
              {t.result.message && <div className="comment mono">{t.result.message}</div>}
            </div>
          </li>
        )}
        {!t.results.length && t.result.status === 'untested' && <li className="meta">No results yet.</li>}
      </ul>
      {t.otherRuns.length > 0 && (
        <>
          <h5>In other runs</h5>
          <ul className="other-runs">
            {t.otherRuns.map((o) => (
              <li key={o.run}>
                <StatusPill status={o.status} /> <span className="mono">{o.run}</span> {o.name}
                <span className="meta"> · {new Date(o.at).toLocaleDateString(locale)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** A run, TestRail style: progress, its tests by feature with status, and the selected test. */
export function TestRunView({
  api,
  run,
  onRun,
  onOpen,
  onListChanged,
  onOpenRun,
  onOpenPlan,
  canManage = true,
  show,
  after,
  me,
}: {
  api: Api;
  run: RunDetail;
  onRun: (r: RunDetail) => void;
  onOpen: (ref: string) => void;
  onListChanged: () => void;
  onOpenRun?: (ref: string) => void;
  onOpenPlan?: (ref: string) => void;
  canManage?: boolean;
  /** What comes before the numbers, such as the screens of a browser run. */
  show?: ReactNode;
  /** What comes after the list of tests, such as the triage of its failures. */
  after?: ReactNode;
  /** The reader's email, for "My tests". */
  me?: string;
}) {
  const [tab, setTab] = useState<'tests' | 'activity' | 'progress' | 'defects'>('tests');
  const [tester, setTester] = useState('');
  const [text, setText] = useState('');
  const [order, setOrder] = useState<'folder' | 'first'>('folder');
  const [first, setFirst] = useState<TestFirst[] | null>(null);
  const [shut, setShut] = useState<Set<string>>(new Set());
  const [insight, setInsight] = useState<Insight | null>(null);
  /** The result just given with a key, which can be taken back. */
  const [said, setSaid] = useState<{ caseRef: string; choice: StatusChoice; before: StatusChoice; last: boolean } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState('');
  const [filter, setFilter] = useState<ResultStatus | ''>('');
  const [error, setError] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [statuses, setStatuses] = useState<ResultStatusDef[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [bulkStatus, setBulkStatus] = useState<StatusChoice | ''>('');
  const [bulkComment, setBulkComment] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState('');
  const key = projectOf(run.ref);
  useEffect(() => {
    setPicked('');
    setChosen(new Set());
    setEditing(false);
    setTab('tests');
    setTester('');
    setText('');
    setShut(new Set());
    setSaid(null);
    setInsight(null);
    setFirst(null);
  }, [run.ref]);
  useEffect(() => {
    if (tab === 'tests') return;
    let here = true;
    api.runInsight(run.ref).then((i) => here && setInsight(i), (e) => here && setError(e.message));
    return () => void (here = false);
  }, [api, run, tab]);
  useEffect(() => {
    if (order !== 'first') return;
    let here = true;
    api.testFirst(run.ref).then((f) => here && setFirst(f), (e) => here && setError(e.message));
    return () => void (here = false);
  }, [api, run, order]);
  useEffect(() => {
    api.members().then(setMembers, () => setMembers([]));
    api.resultStatuses(key).then(setStatuses, () => setStatuses([]));
  }, [api, key]);

  const reasons = useMemo(() => new Map(first?.map((f) => [f.caseRef, f])), [first]);
  const shownRows = useMemo(() => {
    const rows = filtered(run.results, { status: filter, tester, text });
    if (order !== 'first') return rows;
    const by = new Map(rows.filter(isLeft).map((r) => [r.caseRef, r]));
    return (first ?? []).flatMap((f) => by.get(f.caseRef) ?? []);
  }, [run, filter, tester, text, order, first]);
  const tree = useMemo(() => folders(run.results, shownRows, tr('(No feature)')), [run, shownRows]);
  /** The tests from top to bottom as they are on screen. */
  const inOrder = order === 'first' ? shownRows : flat(tree, shut);
  const myId = members.find((m) => m.email === me)?.id;
  const testers = [...new Map(run.results.filter((r) => r.assigned_to).map((r) => [r.assigned_to!, r.assignee ?? ''])).entries()]
    .filter(([id]) => id !== myId).sort((x, y) => x[1].localeCompare(y[1]));

  const choiceOf = (r: RunTestRow): StatusChoice => (r.custom_status_id ? `c:${r.custom_status_id}` : (r.status as ResultStatus));
  const done = (caseRef: string, choice: StatusChoice) => {
    const before = run.results.find((r) => r.caseRef === caseRef);
    const next = nextTest(inOrder, caseRef);
    setSaid(before ? { caseRef, choice, before: choiceOf(before), last: !next } : null);
    if (next) setPicked(next);
  };
  useEffect(() => {
    if (tab !== 'tests') return;
    const key = (e: KeyboardEvent) => {
      const step = e.key === 'j' || (picked && e.key === 'ArrowDown') ? 1 : e.key === 'k' || (picked && e.key === 'ArrowUp') ? -1 : 0;
      if (!step || !pressed(e)) return;
      const to = beside(inOrder, picked, step);
      if (!to) return;
      e.preventDefault();
      setPicked(to);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  useEffect(() => {
    if (picked) list.current?.querySelector('tr.selected')?.scrollIntoView({ block: 'nearest' });
  }, [picked]);

  const act = async (name: string, fn: () => Promise<RunDetail | void>) => {
    setBusy(name);
    setError('');
    try {
      const next = await fn();
      if (next) onRun(next);
      onListChanged();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy('');
    }
  };
  const quick = (caseRef: string, choice: StatusChoice) => act('quick', () => api.addResult(run.ref, { caseRef, ...choiceBody(choice, statuses) }));
  const toggle = (ref: string) =>
    setChosen((c) => {
      const n = new Set(c);
      if (n.has(ref)) n.delete(ref);
      else n.add(ref);
      return n;
    });
  const allShown = shownRows.length > 0 && shownRows.every((r) => chosen.has(r.caseRef));
  const editable = !run.closed && run.source !== 'browser';
  const choices: StatusChoice[] = [
    ...(['passed', 'blocked', 'retest', 'failed', 'untested'] as ResultStatus[]),
    ...statuses.filter((x) => x.active).map((x) => `c:${x.id}` as StatusChoice),
  ];
  const download = async () => {
    try {
      const blob = await api.csv(`/runs/${run.ref}/results.csv`);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${run.ref}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const table = (rows: RunTestRow[]) => (
    <table className="results compact run-table">
      <tbody>
        {rows.map((r) => {
          const choice = choiceOf(r);
          const look = choiceLook(choice, statuses);
          return (
            <tr key={r.caseRef} className={picked === r.caseRef ? 'selected' : ''} onClick={() => setPicked(r.caseRef)}>
              {editable && (
                <td className="pick" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={chosen.has(r.caseRef)} onChange={() => toggle(r.caseRef)} aria-label={`Select ${r.caseRef}`} />
                </td>
              )}
              <td className="mono id">{r.caseRef}</td>
              <td>
                {r.title}
                {r.rows && <span className="badge rows-badge" title="Rows of test data tested">{r.rows.done}/{r.rows.total} rows</span>}
                {r.defect && <span className="badge bug-badge">{r.defect}</span>}
                {order === 'first' && <Why f={reasons.get(r.caseRef)} />}
                {r.status === 'failed' && r.message && <div className="message mono">{r.message.split('\n')[0]}</div>}
              </td>
              <td className="status-cell" onClick={(e) => e.stopPropagation()}>
                {!editable ? (
                  <StatusPill status={r.status} custom={customOf(r.custom_status_id, statuses)} />
                ) : (
                  <select
                    className={`status-select s-${r.status}`}
                    value={choice}
                    style={{ background: look.color }}
                    aria-label={`Status of ${r.caseRef}`}
                    onChange={(e) => quick(r.caseRef, e.target.value as StatusChoice)}
                  >
                    {choices.map((c) => (
                      <option key={c} value={c}>
                        {choiceLook(c, statuses).label}
                      </option>
                    ))}
                    {r.status === 'skipped' && !r.custom_status_id && <option value="skipped">Skipped</option>}
                    {r.custom_status_id && !choices.includes(choice) && <option value={choice}>{look.label}</option>}
                  </select>
                )}
                {r.assignee && <div className="assignee-cell" title={`Assigned to ${r.assignee}`}>{r.assignee}</div>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <div className="testrail-run">
      <div className="run-title">
        <div>
          <h3>
            <span className="mono">{run.ref}</span> {run.name}
          </h3>
          <div className="meta">
            {SOURCE[run.source] ?? run.source}
            {run.plan && (
              <>
                {' · in plan '}
                <button className="link" onClick={() => onOpenPlan?.(run.plan!.ref)}>
                  <span className="mono">{run.plan.ref}</span> {run.plan.name}
                </button>
              </>
            )}
            {run.milestone ? ` · milestone ${run.milestone}` : ''}
            {run.created_at ? ` · started ${new Date(run.created_at).toLocaleString(locale)}` : ''}
            {run.createdBy ? ` by ${run.createdBy}` : ''}
            {run.rerunOf && (
              <>
                {' · rerun of '}
                <button className="link mono" onClick={() => onOpenRun?.(run.rerunOf!)}>
                  {run.rerunOf}
                </button>
              </>
            )}
            {run.closed ? ` · closed by ${run.closed_by}` : ''}
          </div>
          {run.description && <p className="meta">{run.description}</p>}
        </div>
        <span className="spacer" />
        <div className="run-actions">
          <button className="ghost" onClick={download} title="Download this run's tests and results as CSV">
            Export CSV
          </button>
          {canManage && run.source === 'manual' && (
            <select
              className="rerun"
              value=""
              aria-label="Rerun"
              disabled={!!busy}
              onChange={async (e) => {
                const v = e.target.value;
                if (!v) return;
                const only = v === 'all' ? undefined : (['failed', 'blocked', 'retest', 'untested'] as ResultStatus[]);
                setBusy('rerun');
                setError('');
                try {
                  const next = await api.rerun(run.ref, { only });
                  onListChanged();
                  if (onOpenRun) onOpenRun(next.ref);
                  else onRun(next);
                } catch (err) {
                  setError((err as Error).message);
                } finally {
                  setBusy('');
                }
              }}
            >
              <option value="">{busy === 'rerun' ? 'Starting…' : 'Rerun…'}</option>
              <option value="all">Rerun all tests</option>
              <option value="open">Rerun tests not passed</option>
            </select>
          )}
          {canManage && editable && run.source === 'manual' && <button onClick={() => setEditing(!editing)}>Edit</button>}
          {canManage && editable && (
            <button onClick={() => act('close', () => api.closeRun(run.ref))} disabled={!!busy}>
              Close run
            </button>
          )}
          {run.closed && <span className="badge">Closed</span>}
        </div>
      </div>
      {editing && (
        <EditRun
          api={api}
          run={run}
          onCancel={() => setEditing(false)}
          onSaved={(r) => {
            setEditing(false);
            onRun(r);
            onListChanged();
          }}
        />
      )}
      {show}
      <RunStats run={run} statuses={statuses} />
      {error && <p className="error">{error}</p>}
      <Tabs
        label="Views of this run" tab={tab} onTab={(t) => (setTab(t), setError(''))}
        tabs={[
          { id: 'tests', label: tr('Tests'), count: run.results.length },
          { id: 'activity', label: tr('Activity') },
          { id: 'progress', label: tr('Progress') },
          { id: 'defects', label: tr('Defects'), count: insight?.defects.length ?? new Set(run.results.flatMap((r) => r.defect ?? [])).size },
        ]}
      />
      {tab !== 'tests' && !insight && !error && <p className="meta">Loading…</p>}
      {tab === 'activity' && insight && <ActivityTab i={insight} onPick={(r) => (setTab('tests'), setFilter(''), setTester(''), setText(''), setOrder('folder'), setShut(new Set()), setPicked(r.caseRef))} />}
      {tab === 'progress' && insight && <ProgressTab i={insight} />}
      {tab === 'defects' && insight && (
        <DefectsTab defects={insight.defects} onOpen={onOpen} empty={tr('No bugs filed from this run. A failed test files one with its steps and message filled in.')} />
      )}
      {tab === 'tests' && <>
      <div className="run-filter">
        <span className="meta">Show:</span>
        {(['', 'failed', 'blocked', 'retest', 'untested', 'passed'] as const).map((s) => (
          <button key={s || 'all'} className={`chip-btn ${filter === s ? 'on' : ''}`} onClick={() => setFilter(s)}>
            {s ? STATUS[s].label : 'All'}
            {s ? ` (${run.summary[s] ?? 0})` : ` (${run.results.length})`}
          </button>
        ))}
      </div>
      <div className="run-filter second">
        <input type="search" value={text} placeholder="Find a test" aria-label="Find a test" onChange={(e) => setText(e.target.value)} />
        <select value={tester} aria-label="Assigned to" onChange={(e) => setTester(e.target.value)}>
          <option value="">Everyone's tests</option>
          {myId && <option value={myId}>{`My tests (${run.results.filter((r) => r.assigned_to === myId).length})`}</option>}
          {testers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          <option value="-">Assigned to nobody</option>
        </select>
        <div className="ti-switch" role="radiogroup" aria-label="Order">
          <button role="radio" aria-checked={order === 'folder'} onClick={() => setOrder('folder')}>By folder</button>
          <button role="radio" aria-checked={order === 'first'} title="Tests without a result, the likeliest to fail first" onClick={() => setOrder('first')}>Test first</button>
        </div>
        <span className="spacer" />
        {editable && members.length > 0 && !chosen.size && (
          <select
            className="assign-all"
            value=""
            aria-label="Assign untested tests"
            onChange={async (e) => {
              if (!e.target.value) return;
              await act('assign', () => api.assignTests(run.ref, e.target.value === '-' ? null : e.target.value));
            }}
          >
            <option value="">Assign untested to…</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name || m.email}
              </option>
            ))}
            <option value="-">Nobody</option>
          </select>
        )}
      </div>
      {editable && chosen.size > 0 && (
        <div className="bulk-bar" role="toolbar" aria-label="Selected tests">
          <b>{chosen.size} selected</b>
          <select value={bulkStatus} aria-label="Result for the selected tests" onChange={(e) => setBulkStatus(e.target.value as StatusChoice)}>
            <option value="">Add result…</option>
            {choices.filter((c) => c !== 'untested').map((c) => (
              <option key={c} value={c}>
                {choiceLook(c, statuses).label}
              </option>
            ))}
          </select>
          {bulkStatus && (
            <>
              <input value={bulkComment} placeholder="Comment (optional)" onChange={(e) => setBulkComment(e.target.value)} aria-label="Comment" />
              <button
                className="primary"
                disabled={!!busy}
                onClick={async () => {
                  const ok = await act('bulk', () =>
                    api.bulkResult(run.ref, { caseRefs: [...chosen], ...choiceBody(bulkStatus, statuses), message: bulkComment.trim() || undefined }),
                  );
                  if (ok) {
                    setChosen(new Set());
                    setBulkStatus('');
                    setBulkComment('');
                  }
                }}
              >
                {busy === 'bulk' ? 'Saving…' : `Add ${chosen.size} results`}
              </button>
            </>
          )}
          {canManage && members.length > 0 && (
            <select
              value=""
              aria-label="Assign the selected tests"
              onChange={async (e) => {
                if (!e.target.value) return;
                await act('assign', () => api.assignTests(run.ref, e.target.value === '-' ? null : e.target.value, [...chosen]));
              }}
            >
              <option value="">Assign to…</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name || m.email}
                </option>
              ))}
              <option value="-">Nobody</option>
            </select>
          )}
          {canManage && run.source === 'manual' && (
            <button
              className="danger-link"
              disabled={!!busy}
              title="Take the selected tests out of this run, with their results here"
              onClick={async () => {
                if (await act('remove', () => api.removeTests(run.ref, [...chosen]))) {
                  setChosen(new Set());
                  setPicked('');
                }
              }}
            >
              Remove from run
            </button>
          )}
          <span className="spacer" />
          <button className="link" onClick={() => setChosen(new Set())}>
            Clear
          </button>
        </div>
      )}
      {editable && (
        <p className="ti-keys meta">
          {said ? (
            <span role="status">
              <span className="mono">{said.caseRef}</span>: {choiceLook(said.choice, statuses).label}.{' '}
              {said.last && <>No tests left here. </>}
              <button className="link" onClick={() => void quick(said.caseRef, said.before).then(() => (setPicked(said.caseRef), setSaid(null)))}>Undo</button>
            </span>
          ) : (
            <>With a test open: <kbd>P</kbd> passed, <kbd>F</kbd> failed, <kbd>B</kbd> blocked, <kbd>R</kbd> retest, and on to the next. <kbd>J</kbd> and <kbd>K</kbd> move down and up.</>
          )}
        </p>
      )}
      <div className={`run-body ${picked ? 'with-test' : ''}`}>
        <div className="run-tests" ref={list}>
          {editable && shownRows.length > 0 && (
            <label className="select-all">
              <input
                type="checkbox"
                checked={allShown}
                onChange={() => setChosen(allShown ? new Set() : new Set(shownRows.map((r) => r.caseRef)))}
              />{' '}
              Select all {filter ? STATUS[filter].label.toLowerCase() : ''} ({shownRows.length})
            </label>
          )}
          {order === 'folder'
            ? <FolderList list={tree} shut={shut} rows={table} onShut={(path) => setShut((was) => {
                const now = new Set(was);
                if (!now.delete(path)) now.add(path);
                return now;
              })} />
            : first && shownRows.length > 0 && table(shownRows)}
          {order === 'first' && !first && !error && <p className="meta">Loading…</p>}
          {!shownRows.length && (order === 'folder' || first) && (
            <p className="meta">{order === 'first' && !run.results.some(isLeft) ? 'Every test has a result.' : 'No tests match.'}</p>
          )}
        </div>
        {picked && (
          <TestPanel
            api={api}
            run={run}
            caseRef={picked}
            members={members}
            statuses={statuses}
            onOpen={onOpen}
            onDone={done}
            onSaved={(r) => {
              setSaid(null);
              onRun(r);
              onListChanged();
            }}
          />
        )}
      </div>
      {after}
      </>}
    </div>
  );
}

const LEVEL = { high: tr('High'), medium: tr('Medium'), low: tr('Low') };

/** Why a test is this high in the list. */
function Why({ f }: { f?: TestFirst }) {
  if (!f) return null;
  return (
    <div className="ti-why">
      <span className={`ti-level ${f.level}`}>{LEVEL[f.level]}</span>
      <span className="meta">{f.reasons.length ? f.reasons.map(reason).join(' · ') : 'Passed lately, nothing points to a problem'}</span>
    </div>
  );
}

/** Edit a run's name, description and milestone, as TestRail's run Edit. */
function EditRun({ api, run, onSaved, onCancel }: { api: Api; run: RunDetail; onSaved: (r: RunDetail) => void; onCancel: () => void }) {
  const [name, setName] = useState(run.name);
  const [description, setDescription] = useState(run.description ?? '');
  const [milestone, setMilestone] = useState(run.release_id ?? '');
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    api.milestones(projectOf(run.ref)).then(setMilestones, () => setMilestones([]));
  }, [api, run.ref]);
  return (
    <form
      className="edit-run"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          onSaved(await api.updateRun(run.ref, { name: name.trim(), description: description.trim() || null, releaseId: milestone || null }));
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <label>
        Name
        <input value={name} required onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Description
        <input value={description} onChange={(e) => setDescription(e.target.value)} />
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
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button className="primary" disabled={!name.trim()}>
          Save
        </button>
      </div>
    </form>
  );
}

/** "Add Test Run": a name, and all cases, a feature folder, a story or epic, or picked cases. */
export function AddTestRun({
  api,
  projectKey,
  onCreated,
  onCancel,
  initialMilestone,
}: {
  api: Api;
  projectKey: string;
  onCreated: (ref: string) => void;
  onCancel: () => void;
  initialMilestone?: string;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState<'all' | 'feature' | 'item'>('all');
  const [features, setFeatures] = useState<string[]>([]);
  const [feature, setFeature] = useState('');
  const [itemRef, setItemRef] = useState('');
  const [milestone, setMilestone] = useState(initialMilestone ?? '');
  const [assignTo, setAssignTo] = useState('');
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    api.milestones(projectKey).then((m) => setMilestones(m.filter((x) => x.status !== 'released')), () => setMilestones([]));
    api.members().then(setMembers, () => setMembers([]));
    const flat = (n: FeatureNode[]): string[] => n.flatMap((x) => [...(x.path ? [x.path] : []), ...flat(x.children)]);
    api.features(projectKey).then((t) => setFeatures(flat(t)), () => setFeatures([]));
  }, [api, projectKey]);

  return (
    <form
      className="tile add-run"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          const run = await api.createRun(projectKey, {
            name: name.trim(),
            description: description.trim() || undefined,
            ...(milestone ? { releaseId: milestone } : {}),
            ...(assignTo ? { assignTo } : {}),
            scope: mode,
            ...(mode === 'feature' ? { feature } : {}),
            ...(mode === 'item' ? { itemRef } : {}),
          });
          onCreated(run.ref);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>Add test run</h3>
      <label>
        Name
        <input value={name} required placeholder="Release 2.0 regression" onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Description
        <input value={description} placeholder="Build 2.0.0-rc1 on staging" onChange={(e) => setDescription(e.target.value)} />
      </label>
      <div className="row">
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
        <label>
          Assign to
          <select value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
            <option value="">Nobody</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name || m.email}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="run-scope">
        <label>
          <input type="radio" checked={mode === 'all'} onChange={() => setMode('all')} /> Include all test cases
        </label>
        <label>
          <input type="radio" checked={mode === 'feature'} onChange={() => setMode('feature')} /> Cases in one feature
          {mode === 'feature' && (
            <select value={feature} onChange={(e) => setFeature(e.target.value)} required>
              <option value="">Pick a feature…</option>
              {features.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          )}
        </label>
        <label>
          <input type="radio" checked={mode === 'item'} onChange={() => setMode('item')} /> Cases for a story or epic (an epic
          includes its stories)
          {mode === 'item' && (
            <ItemSearch api={api} projectKey={projectKey} value={itemRef} onPick={setItemRef} required label="Story or epic" />
          )}
        </label>
      </fieldset>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button className="primary" disabled={busy || !name.trim()}>
          {busy ? 'Adding…' : 'Add test run'}
        </button>
      </div>
    </form>
  );
}

/** A story's, epic's or task's Tests section: every linked case with its latest result, failing first. */
export function ItemTestsSection({ api, itemRef, onOpenRun }: { api: Api; itemRef: string; onOpenRun?: (run: string) => void }) {
  const [data, setData] = useState<import('./api').ItemTests | null>(null);
  useEffect(() => {
    setData(null);
    api.itemTests(itemRef).then(setData, () => setData(null));
  }, [api, itemRef]);
  if (!data) return null;
  const s = data.summary;
  const bad = s.failed + s.blocked;
  return (
    <>
      <h4>
        Tests{' '}
        {data.tests.length > 0 && (
          <span className={`tests-flag ${bad ? 'bad' : s.untested + s.retest ? 'open' : 'good'}`}>
            {s.failed ? `${s.failed} failing` : s.blocked ? `${s.blocked} blocked` : s.untested + s.retest ? `${s.passed}/${s.total} passed` : 'all passing'}
          </span>
        )}
      </h4>
      {!data.tests.length && <p className="meta">No test cases are mapped to {itemRef}. QA maps them on the Test cases page.</p>}
      {data.tests.length > 0 && (
        <>
          <div className="run-bar small" aria-hidden="true">
            {(['passed', 'blocked', 'retest', 'failed', 'untested'] as ResultStatus[]).map((k) =>
              s[k as keyof typeof s] ? <div key={k} style={{ width: `${(s[k as keyof typeof s] / s.total) * 100}%`, background: STATUS[k].color }} /> : null,
            )}
          </div>
          <ul className="item-tests">
            {data.tests.map((t) => (
              <li key={t.ref} className={`s-${t.status}`}>
                <StatusPill status={t.status} />
                <div>
                  <span className="mono">{t.ref}</span> {t.title}
                  {t.via.length > 0 && <span className="meta"> · via {t.via.join(', ')}</span>}
                  {t.last && (
                    <div className="meta">
                      {SOURCE[t.last.source] ?? t.last.source}:{' '}
                      {onOpenRun ? (
                        <button className="link mono" onClick={() => onOpenRun(t.last!.run)}>
                          {t.last.run}
                        </button>
                      ) : (
                        <span className="mono">{t.last.run}</span>
                      )}{' '}
                      {t.last.runName}
                      {t.last.commit ? ` @ ${t.last.commit.slice(0, 7)}` : ''} · {new Date(t.last.at).toLocaleDateString(locale)}
                    </div>
                  )}
                  {t.status === 'failed' && t.last?.message && <div className="message mono">{t.last.message.split('\n')[0]}</div>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

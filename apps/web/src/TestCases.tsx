import { locale, tr } from './i18n';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { CASE_STATUS_NAMES, CASE_TYPES } from './api';
import { ItemSearch } from './ItemSearch';
import type {
  Api, BulkCaseAction, DataTable, SharedSteps, CaseFields, CaseFinding, CaseHistoryRow, CasePriority, CaseResults, CaseRules, CaseStatus, CaseTemplate, FeatureNode,
  TestCaseDetail, TestCaseRow,
} from './api';
import { Icon } from './icons';
import { StatusPill } from './TestRun';
import { DataEditor } from './tests/DataEditor';
import { blankStep, dataGap, fromDraft, stepGaps, tidy, toDraft, type DraftStep } from './tests/repeat';
import { StepsEditor } from './tests/StepsEditor';

const NO_FEATURE = tr('(No feature)');

/** Every folder path in the tree, for the "Feature" picker. */
function paths(nodes: FeatureNode[]): string[] {
  return nodes.flatMap((n) => [...(n.path ? [n.path] : []), ...paths(n.children)]);
}

/** The paths of a folder's parents, such as "A" and "A > B" for "A > B > C". */
function ancestors(path: string): string[] {
  const parts = path.split(' > ');
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join(' > '));
}

/** Every folder that has subfolders, for "Expand all". */
function parents(nodes: FeatureNode[]): string[] {
  return nodes.flatMap((n) => (n.children.length ? [n.path, ...parents(n.children)] : []));
}

/** The tree cut down to folders whose name matches, with the parents that lead to them. */
function matching(nodes: FeatureNode[], q: string): FeatureNode[] {
  return nodes.flatMap((n) => {
    if (n.name.toLowerCase().includes(q)) return [n];
    const children = matching(n.children, q);
    return children.length ? [{ ...n, children }] : [];
  });
}

/**
 * The section tree. Every folder starts collapsed: the arrow opens and closes one, picking a folder opens it,
 * and the arrow keys move through the tree the way a file explorer does.
 */
function Tree({
  nodes, selected, onPick, expanded, onToggle, depth = 0,
}: {
  nodes: FeatureNode[];
  selected: string | null;
  onPick: (p: string) => void;
  expanded: (path: string) => boolean;
  onToggle: (path: string, open?: boolean) => void;
  depth?: number;
}) {
  return (
    <ul className="feature-tree" role={depth ? 'group' : 'tree'}>
      {nodes.map((n) => {
        const kids = n.children.length > 0;
        const isOpen = kids && expanded(n.path);
        return (
          <li key={`${n.path}|${n.name}`} role="treeitem" aria-expanded={kids ? isOpen : undefined} aria-selected={selected === n.path}>
            <div className={`folder-row ${selected === n.path ? 'on' : ''}`} style={{ paddingLeft: 2 + depth * 14 }}>
              {kids ? (
                <button
                  className={`twisty ${isOpen ? 'open' : ''}`}
                  aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${n.name}`}
                  tabIndex={-1}
                  onClick={() => onToggle(n.path)}
                >
                  <Icon name="chevron" />
                </button>
              ) : (
                <span className="twisty none" />
              )}
              <button
                className={`folder ${selected === n.path ? 'on' : ''}`}
                title={n.path || n.name}
                onClick={() => {
                  onPick(n.path);
                  if (kids) onToggle(n.path, true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' && kids) {
                    e.preventDefault();
                    if (!isOpen) onToggle(n.path, true);
                    else moveFocus(e.currentTarget, 1);
                  } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    if (isOpen) onToggle(n.path, false);
                    else focusParent(e.currentTarget);
                  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    moveFocus(e.currentTarget, e.key === 'ArrowDown' ? 1 : -1);
                  }
                }}
              >
                <Icon name="folder" /> <span className="folder-name">{n.name}</span>
                <span className="count" title={n.own !== n.total ? `${n.own} here, ${n.total} with subsections` : undefined}>
                  {n.total}
                </span>
              </button>
            </div>
            {isOpen && (
              <Tree nodes={n.children} selected={selected} onPick={onPick} expanded={expanded} onToggle={onToggle} depth={depth + 1} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Moves keyboard focus to the next or previous folder shown in the tree. */
function moveFocus(from: HTMLElement, dir: 1 | -1) {
  const all = [...(from.closest('.folders')?.querySelectorAll<HTMLButtonElement>('button.folder') ?? [])];
  all[all.indexOf(from as HTMLButtonElement) + dir]?.focus();
}

function focusParent(from: HTMLElement) {
  from.closest('li')?.parentElement?.closest('li')?.querySelector<HTMLButtonElement>(':scope > .folder-row > button.folder')?.focus();
}

/** Picks a story or epic (or task) from the project to map a case to, by searching for it. */
function ItemPicker({ api, projectKey, exclude, onPick, label = tr('Map to a story or epic') }: { api: Api; projectKey: string; exclude: string[]; onPick: (ref: string) => void; label?: string }) {
  return <ItemSearch api={api} projectKey={projectKey} exclude={exclude} onPick={onPick} label={label} placeholder={`+ ${label}…`} clearOnPick />;
}

/** Cases the list draws at a time. */
const PAGE = 200;

const PRIORITIES: CasePriority[] = ['critical', 'high', 'medium', 'low'];
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** "1h 15m" from minutes. */
export function estimateText(minutes: number | null | undefined): string {
  if (!minutes) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h}h` : '', m ? `${m}m` : ''].filter(Boolean).join(' ');
}

export function CaseStatusPill({ status }: { status: CaseStatus }) {
  return <span className={`case-status ${status}`}>{CASE_STATUS_NAMES[status]}</span>;
}

/** What the form holds while someone writes a case. */
interface Draft {
  feature: string;
  title: string;
  template: CaseTemplate;
  type: string;
  priority: CasePriority;
  estimate: string;
  objective: string;
  preconditions: string;
  steps: DraftStep[];
  stepsText: string;
  expectedText: string;
  dataTable: DataTable | null;
}

function draftOf(c?: TestCaseDetail, folder = ''): Draft {
  return {
    feature: c?.feature ?? folder,
    title: c?.title ?? '',
    template: c?.template ?? 'steps',
    type: c?.case_type ?? 'functional',
    priority: c?.priority ?? 'medium',
    estimate: estimateText(c?.estimate_minutes),
    objective: c?.objective ?? '',
    preconditions: c?.preconditions ?? '',
    steps: c?.steps.length ? toDraft(c.steps) : [blankStep()],
    stepsText: c?.steps_text ?? '',
    expectedText: c?.expected_text ?? '',
    dataTable: c?.data_table ?? null,
  };
}

/** The same checks the server makes before it saves a case, so the form can say what's missing as you write. */
function missing(d: Draft, sets: SharedSteps[], rules: CaseRules | null): string[] {
  const data = dataGap(d.dataTable);
  const out: string[] = data ? [data] : [];
  if (rules && !rules.enforced) return out;
  if (!d.title.trim()) out.unshift('a title');
  if (d.template === 'steps') return [...out, ...stepGaps(d.steps, sets, rules)];
  if (!d.stepsText.trim()) out.push(tr('the steps'));
  if (!d.expectedText.trim()) out.push(tr('the expected result'));
  return out;
}

function fieldsOf(d: Draft): CaseFields {
  return {
    title: d.title.trim(),
    feature: d.feature,
    template: d.template,
    type: d.type,
    priority: d.priority,
    estimate: d.estimate.trim(),
    objective: d.objective.trim(),
    preconditions: d.preconditions.trim(),
    steps: d.template === 'steps' ? fromDraft(d.steps) : [],
    dataTable: tidy(d.dataTable),
    stepsText: d.template === 'text' ? d.stepsText.trim() : '',
    expectedText: d.template === 'text' ? d.expectedText.trim() : '',
  };
}

/**
 * The case editor, TestRail and Zephyr style: a template (separate steps, or one block of text),
 * type, priority, estimate, objective and preconditions, then steps with test data and an expected result each.
 */
function CaseEditor({
  api,
  projectKey,
  folders,
  rules,
  start,
  folder = '',
  onSaved,
  onCancel,
}: {
  api: Api;
  projectKey: string;
  folders: string[];
  rules: CaseRules | null;
  /** The case being edited; none when adding one. */
  start?: TestCaseDetail;
  folder?: string;
  onSaved: (c: { ref: string }) => void;
  onCancel?: () => void;
}) {
  const [d, setD] = useState<Draft>(() => draftOf(start, folder));
  const [mapped, setMapped] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<Draft>) => setD({ ...d, ...patch });
  const [sets, setSets] = useState<SharedSteps[]>([]);
  useEffect(() => {
    api.sharedSteps(projectKey).then(setSets, () => setSets([]));
  }, [api, projectKey]);
  const texts = [
    d.preconditions, d.stepsText, d.expectedText,
    ...d.steps.flatMap((s) => (s.shared ? (sets.find((x) => x.id === s.shared)?.steps ?? []) : [s]).flatMap((x) => [x.action, x.expected ?? '', x.data ?? ''])),
  ];
  const gaps = missing(d, sets, rules);
  const resets = start && rules?.requireReview && (start.status === 'approved' || start.status === 'review');
  return (
    <form
      className="tile case-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          const fields = fieldsOf(d);
          const c = start
            ? await api.updateCase(start.ref, fields)
            : await api.createCase(projectKey, { ...fields, title: fields.title ?? '', itemRefs: mapped });
          onSaved(c);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>{start ? `Edit ${start.ref}` : 'Add test case'}</h3>
      <div className="form-grid case-fields">
        <label className="wide">
          Title
          <input value={d.title} required placeholder="Pay with a saved card" onChange={(e) => set({ title: e.target.value })} />
        </label>
        <label>
          Section
          <input list="feature-paths" value={d.feature} placeholder="Checkout > Payments" onChange={(e) => set({ feature: e.target.value })} />
          <datalist id="feature-paths">
            {folders.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
        </label>
        <label>
          Template
          <select value={d.template} onChange={(e) => set({ template: e.target.value as CaseTemplate })}>
            <option value="steps">Test case (steps)</option>
            <option value="text">Test case (text)</option>
          </select>
        </label>
        <label>
          Type
          <select value={d.type} onChange={(e) => set({ type: e.target.value })}>
            {CASE_TYPES.map((t) => (
              <option key={t} value={t}>
                {cap(t)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Priority
          <select value={d.priority} onChange={(e) => set({ priority: e.target.value as CasePriority })}>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {cap(p)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Estimate
          <input value={d.estimate} placeholder="15m" onChange={(e) => set({ estimate: e.target.value })} />
        </label>
        <label className="wide">
          Objective
          <textarea rows={2} value={d.objective} placeholder="What this case proves" onChange={(e) => set({ objective: e.target.value })} />
        </label>
        <label className="wide">
          Preconditions
          <textarea rows={2} value={d.preconditions} placeholder="A signed-in shopper with a saved card" onChange={(e) => set({ preconditions: e.target.value })} />
        </label>
      </div>
      {d.template === 'steps' ? (
        <StepsEditor steps={d.steps} sets={sets} everyExpected={rules?.everyStepExpected} onChange={(steps) => set({ steps })} />
      ) : (
        <div className="form-grid">
          <label className="wide">
            Steps
            <textarea rows={5} value={d.stepsText} placeholder={'1. Open the cart\n2. Pay with the saved Visa'} onChange={(e) => set({ stepsText: e.target.value })} />
          </label>
          <label className="wide">
            Expected result
            <textarea rows={3} value={d.expectedText} placeholder="The order is placed and the card is charged once" onChange={(e) => set({ expectedText: e.target.value })} />
          </label>
        </div>
      )}
      <DataEditor table={d.dataTable} texts={texts} onChange={(dataTable) => set({ dataTable })} />
      {!start && (
        <div className="map-row">
          <span className="meta">Tests:</span>
          {mapped.map((r) => (
            <span key={r} className="chip">
              {r} <button type="button" aria-label={`Remove ${r}`} onClick={() => setMapped(mapped.filter((x) => x !== r))}>×</button>
            </span>
          ))}
          <ItemPicker api={api} projectKey={projectKey} exclude={mapped} onPick={(r) => setMapped([...mapped, r])} />
          {rules?.requireReference && !mapped.length && <span className="meta">Needed before review.</span>}
        </div>
      )}
      {gaps.length > 0 && <p className="case-gaps">Still needs {gaps.join(', ')}.</p>}
      {resets && <p className="meta">Saving a change to the steps sends this case back to Draft for another review.</p>}
      {error && <p className="error">{error}</p>}
      <div className="actions">
        {onCancel && (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button className="primary" disabled={busy || gaps.length > 0}>
          {busy ? 'Saving…' : start ? 'Save' : rules?.requireReview ? 'Add as draft' : 'Add test case'}
        </button>
      </div>
    </form>
  );
}

function CaseView({
  api,
  projectKey,
  caseRef,
  folders,
  rules,
  me,
  canManage,
  canApprove,
  onChanged,
  onOpen,
  onStep,
  position,
}: {
  api: Api;
  projectKey: string;
  caseRef: string;
  folders: string[];
  rules: CaseRules | null;
  me: string;
  canManage: boolean;
  canApprove: boolean;
  onChanged: () => void;
  onOpen: (ref: string) => void;
  /** Steps to the previous or next case in the list, as TestRail's arrows. */
  onStep?: (dir: -1 | 1) => void;
  position?: string;
}) {
  const [tab, setTab] = useState<CaseTab>('details');
  const [c, setC] = useState<TestCaseDetail | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [findings, setFindings] = useState<CaseFinding[]>([]);
  const [sendingBack, setSendingBack] = useState(false);
  const [note, setNote] = useState('');
  const [sets, setSets] = useState<SharedSteps[]>([]);
  const shares = !!c?.steps.some((s) => s.shared);
  useEffect(() => {
    if (shares) api.sharedSteps(projectKey).then(setSets, () => setSets([]));
  }, [api, projectKey, shares]);
  const reload = useCallback(() => api.testCase(caseRef).then(setC, (e) => setError(e.message)), [api, caseRef]);
  useEffect(() => {
    reload();
  }, [reload]);
  if (!c) return error ? <p className="error">{error}</p> : null;
  const change = async (fn: () => Promise<TestCaseDetail>) => {
    setError('');
    try {
      const next = await fn();
      setC(next);
      setFindings('findings' in next ? (next as { findings: CaseFinding[] }).findings : []);
      setSendingBack(false);
      setNote('');
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (editing) {
    return (
      <CaseEditor
        api={api}
        projectKey={projectKey}
        folders={folders}
        rules={rules}
        start={c}
        onCancel={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          reload();
          onChanged();
        }}
      />
    );
  }
  const ownCase = rules?.separateReviewer && c.created_by === me;
  const deleted = Boolean(c.deleted_at);
  const manage = canManage && !deleted;
  return (
    <section className={`tile case-view ${deleted ? 'deleted' : ''}`}>
      <div className="case-title">
        <span className="mono">{c.ref}</span>
        <h3>{c.title}</h3>
        <CaseStatusPill status={c.status} />
        <span className="spacer" />
        {onStep && (
          <span className="case-nav">
            <button className="ghost" aria-label="Previous case" onClick={() => onStep(-1)}>
              ‹
            </button>
            {position && <span className="meta">{position}</span>}
            <button className="ghost" aria-label="Next case" onClick={() => onStep(1)}>
              ›
            </button>
          </span>
        )}
        {manage && c.status !== 'deprecated' && !deleted && (
          <button onClick={() => setEditing(true)}>
            <Icon name="edit" /> Edit
          </button>
        )}
      </div>
      {deleted && (
        <p className="deleted-note">
          Deleted by {c.deleted_by} on {new Date(c.deleted_at!).toLocaleString(locale)}. It is left out of new runs, coverage and reports; its past
          results stay.{' '}
          {canManage && <button onClick={() => change(() => api.undeleteCase(c.ref))}>Restore</button>}
        </p>
      )}
      <div className="case-props">
        <span>
          <span className="meta">Section</span> <Icon name="folder" /> {c.feature || NO_FEATURE}
        </span>
        <span>
          <span className="meta">Type</span> {tr(cap(c.case_type))}
        </span>
        <span>
          <span className="meta">Priority</span> <span className={`prio ${c.priority}`}>{tr(cap(c.priority))}</span>
        </span>
        {c.estimate_minutes ? (
          <span>
            <span className="meta">Estimate</span> {estimateText(c.estimate_minutes)}
          </span>
        ) : null}
        {c.automation_key && (
          <span>
            <span className="meta">Automation</span> <span className="mono">{c.automation_key}</span>
          </span>
        )}
        {c.created_by && (
          <span>
            <span className="meta">Written by</span> {c.created_by}
          </span>
        )}
        {c.updated_at && (
          <span>
            <span className="meta">Updated</span> {new Date(c.updated_at).toLocaleDateString(locale)}
          </span>
        )}
      </div>
      <div className="case-tabs" role="tablist">
        {CASE_TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab !== 'details' && <CaseActivity api={api} caseRef={c.ref} tab={tab} onOpen={onOpen} />}
      {tab === 'details' && (
      <>
      <div className="review-bar">
        {c.status === 'draft' && (
          <>
            <span className="meta">
              {rules?.requireReview ? 'Draft: send it for review once the steps are ready.' : 'Draft.'}
            </span>
            {manage && (
              <button className="primary" onClick={() => change(() => api.submitCase(c.ref))}>
                Send for review
              </button>
            )}
          </>
        )}
        {c.status === 'review' && (
          <>
            <span className="meta">{ownCase ? 'Waiting for another reviewer: you wrote this case.' : 'Waiting for review.'}</span>
            {canApprove && !ownCase && (
              <>
                <button className="primary" onClick={() => change(() => api.approveCase(c.ref))}>
                  Approve
                </button>
                <button onClick={() => setSendingBack(!sendingBack)}>Send back</button>
              </>
            )}
          </>
        )}
        {c.status === 'approved' && (
          <span className="meta">
            {c.reviewed_by ? `Approved by ${c.reviewed_by}${c.reviewed_at ? ` on ${new Date(c.reviewed_at).toLocaleDateString(locale)}` : ''}.` : 'Approved.'}
          </span>
        )}
        {c.status === 'deprecated' && <span className="meta">Deprecated: kept for history, left out of new runs.</span>}
        <span className="spacer" />
        {manage && c.status !== 'deprecated' && (
          <button className="link" onClick={() => change(() => api.deprecateCase(c.ref))}>
            Deprecate
          </button>
        )}
        {manage && c.status === 'deprecated' && <button onClick={() => change(() => api.restoreCase(c.ref))}>Restore</button>}
        {manage && !deleted && (
          <button className="danger-link" onClick={() => change(() => api.deleteCase(c.ref))} title="Hide it from the repository, runs and coverage; it can be restored">
            Delete
          </button>
        )}
      </div>
      {sendingBack && (
        <form
          className="send-back"
          onSubmit={(e) => {
            e.preventDefault();
            change(() => api.rejectCase(c.ref, note.trim()));
          }}
        >
          <textarea rows={2} value={note} placeholder="What needs to change?" onChange={(e) => setNote(e.target.value)} autoFocus />
          <button className="primary" disabled={!note.trim()}>
            Send back to draft
          </button>
        </form>
      )}
      {c.status === 'draft' && c.review_note && (
        <p className="review-note">
          <strong>Sent back by {c.reviewed_by}:</strong> {c.review_note}
        </p>
      )}
      {findings.length > 0 && (
        <ul className="findings">
          {findings.map((f) => (
            <li key={f.code} className={f.severity}>
              {f.message}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="error">{error}</p>}
      <h5>Tests these stories and epics</h5>
      <div className="map-row">
        {c.items.map((i) => (
          <span key={i.ref} className={`chip ${i.type}`}>
            <button className="link mono" onClick={() => onOpen(i.ref)}>
              {i.ref}
            </button>{' '}
            {i.title}
            {manage && (
              <button aria-label={`Unmap ${i.ref}`} onClick={() => change(() => api.unmapCase(c.ref, i.ref))}>
                ×
              </button>
            )}
          </span>
        ))}
        {!c.items.length && <span className="meta">Not mapped yet.</span>}
        {manage && <ItemPicker api={api} projectKey={projectKey} exclude={c.items.map((i) => i.ref)} onPick={(r) => change(() => api.mapCase(c.ref, r))} />}
      </div>
      {c.covers.length > 0 && (
        <p className="meta">Covers criteria: {c.covers.map((v) => `${v.ref} “${v.criterion}”`).join('; ')}</p>
      )}
      {c.objective && (
        <>
          <h5>Objective</h5>
          <p className="prewrap">{c.objective}</p>
        </>
      )}
      {c.preconditions && (
        <>
          <h5>Preconditions</h5>
          <p className="prewrap">{c.preconditions}</p>
        </>
      )}
      {c.template === 'text' ? (
        <div className="text-case">
          <div>
            <h5>Steps</h5>
            <p className="prewrap">{c.steps_text}</p>
          </div>
          <div>
            <h5>Expected result</h5>
            <p className="prewrap">{c.expected_text}</p>
          </div>
        </div>
      ) : (
        <>
          <h5>Steps</h5>
          <table className="steps-view">
            <thead>
              <tr>
                <th>#</th>
                <th>Step</th>
                <th>Test data</th>
                <th>Expected result</th>
              </tr>
            </thead>
            <tbody>
              {c.steps.map((s, i) => (
                <Fragment key={i}>
                  {s.shared && !s.part && (
                    <tr className="shared-mark">
                      <td className="num"><Icon name="link" /></td>
                      <td colSpan={3}><b>{sets.find((x) => x.id === s.shared)?.title ?? 'Shared steps'}</b> <span className="meta">Shared steps</span></td>
                    </tr>
                  )}
                  <tr className={s.shared ? 'from-shared' : ''}>
                    <td className="num">{i + 1}</td>
                    <td className="prewrap">{s.action}</td>
                    <td className="prewrap mono-ish">{s.data}</td>
                    <td className="prewrap">{s.expected}</td>
                  </tr>
                </Fragment>
              ))}
              {!c.steps.length && (
                <tr>
                  <td colSpan={4} className="meta">
                    No steps.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </>
      )}
      {c.data_table && (
        <>
          <h5>Test data</h5>
          <p className="meta">The steps repeat for each of these {c.data_table.rows.length} rows, and each row gets its own result in a run.</p>
          <div className="data-scroll">
            <table className="data-view">
              <thead><tr><th>#</th>{c.data_table.columns.map((name) => <th key={name}>{name}</th>)}</tr></thead>
              <tbody>
                {c.data_table.rows.map((row, i) => (
                  <tr key={i}><td className="num">{i + 1}</td>{row.map((v, j) => <td key={j}>{v}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      </>
      )}
    </section>
  );
}

type CaseTab = 'details' | 'results' | 'defects' | 'history';
const CASE_TABS: { id: CaseTab; label: string }[] = [
  { id: 'details', label: tr('Details') },
  { id: 'results', label: tr('Tests & results') },
  { id: 'defects', label: tr('Defects') },
  { id: 'history', label: tr('History') },
];

const ACTIONS: Record<string, string> = {
  created: tr('Created'), updated: tr('Edited'), submitted: tr('Sent for review'), approved: tr('Approved'), 'sent back': tr('Sent back'), deprecated: tr('Deprecated'),
  restored: tr('Restored'), mapped: tr('Mapped'), unmapped: tr('Unmapped'), deleted: tr('Deleted'), undeleted: tr('Restored from deleted'), result_recorded: tr('Result'),
};

function changeText(h: CaseHistoryRow): string {
  const c = h.changes as Record<string, unknown>;
  if (h.action === 'mapped' || h.action === 'unmapped') return String(c.item ?? '');
  if (h.action === 'created') return tr(c.copiedFrom ? `copied from ${c.copiedFrom}` : '');
  if (h.action === 'deleted') return tr(`${c.leftOpenRuns ?? 0} untested tests left open runs`);
  if (h.action === 'result_recorded') return [c.custom, c.message].filter(Boolean).join(' · ');
  const names: Record<string, string> = {
    title: 'title', preconditions: 'preconditions', steps: 'steps', feature: 'section', case_type: 'type', priority: 'priority',
    estimate_minutes: 'estimate', objective: 'objective', steps_text: 'steps', expected_text: tr('expected result'), tags: 'tags', template: 'template',
    data_table: tr('test data'),
  };
  const parts = Object.entries(c)
    .filter(([k]) => k in names)
    .map(([k, v]) => (k === 'feature' || k === 'case_type' || k === 'priority' ? `${names[k]} → ${v || '(none)'}` : names[k]));
  if (c.shared) parts.push(tr(`shared steps “${c.shared}” changed`));
  if (c.sharedRemoved) parts.push(tr(`shared steps “${c.sharedRemoved}” deleted, steps kept`));
  if (c.note) parts.push(`“${c.note}”`);
  return [...new Set(parts)].join(', ');
}

/** A case's "Tests & Results", "Defects" and "History", as on TestRail's case page. */
function CaseActivity({ api, caseRef, tab, onOpen }: { api: Api; caseRef: string; tab: Exclude<CaseTab, 'details'>; onOpen: (ref: string) => void }) {
  const [results, setResults] = useState<CaseResults | null>(null);
  const [history, setHistory] = useState<CaseHistoryRow[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (tab === 'history') api.caseHistory(caseRef).then(setHistory, (e) => setError(e.message));
    else api.caseResults(caseRef).then(setResults, (e) => setError(e.message));
  }, [api, caseRef, tab]);
  if (error) return <p className="error">{error}</p>;
  if (tab === 'results') {
    if (!results) return null;
    return (
      <table className="results case-results">
        <thead>
          <tr>
            <th>Run</th>
            <th>Status</th>
            <th>Assigned to</th>
            <th>Tested</th>
            <th>Comment</th>
          </tr>
        </thead>
        <tbody>
          {results.tests.map((t) => (
            <tr key={t.run}>
              <td>
                <span className="mono">{t.run}</span> {t.runName}
                <div className="meta">
                  {t.plan ? `${t.plan} · ` : ''}
                  {t.milestone ? `${t.milestone} · ` : ''}
                  {t.closed ? 'closed' : 'open'}
                </div>
              </td>
              <td>
                <StatusPill status={t.status} custom={t.custom} />
              </td>
              <td>{t.assignee ?? <span className="meta">Nobody</span>}</td>
              <td className="meta">{t.at ? `${t.by} · ${new Date(t.at).toLocaleString(locale)}` : '—'}</td>
              <td className="prewrap">{t.message}</td>
            </tr>
          ))}
          {!results.tests.length && (
            <tr>
              <td colSpan={5} className="meta">
                This case hasn't been in a run yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    );
  }
  if (tab === 'defects') {
    if (!results) return null;
    return (
      <table className="results case-results">
        <thead>
          <tr>
            <th>Bug</th>
            <th>Status</th>
            <th>Severity</th>
            <th>Found in</th>
          </tr>
        </thead>
        <tbody>
          {results.defects.map((d) => (
            <tr key={d.ref}>
              <td>
                <button className="link mono" onClick={() => onOpen(d.ref)}>
                  {d.ref}
                </button>{' '}
                {d.title}
              </td>
              <td>{d.status.replace('_', ' ')}</td>
              <td>{d.severity ?? ''}</td>
              <td className="mono">{d.run}</td>
            </tr>
          ))}
          {!results.defects.length && (
            <tr>
              <td colSpan={4} className="meta">
                No bugs filed from this case's results.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    );
  }
  if (!history) return null;
  return (
    <ul className="case-history">
      {history.map((h, i) => (
        <li key={i}>
          <span className="meta when">{new Date(h.at).toLocaleString(locale)}</span>
          <span className="who">{h.by}</span>
          {h.action === 'result_recorded' ? (
            <span>
              <StatusPill status={String(h.changes.status)} /> in <span className="mono">{h.run}</span> {changeText(h)}
            </span>
          ) : (
            <span>
              <b>{ACTIONS[h.action] ?? h.action}</b> {changeText(h)}
            </span>
          )}
        </li>
      ))}
      {!history.length && <li className="meta">No history yet.</li>}
    </ul>
  );
}

/** The test case repository, TestRail style: feature folders on the left, cases on the right. */
export function TestCases({
  api, projectKey, start = '', onMap, onOpen, canAdd = true, canApprove = false, me = '',
}: { api: Api; projectKey: string; /** The case to open first. */ start?: string; /** Shows a folder as a mind map. */ onMap: (folder: string) => void; onOpen: (ref: string) => void; canAdd?: boolean; canApprove?: boolean; me?: string }) {
  const [tree, setTree] = useState<FeatureNode[]>([]);
  const [cases, setCases] = useState<TestCaseRow[]>([]);
  const [folder, setFolder] = useState<string | null>(null);
  // Folders the person opened; none at first, so the tree starts fully collapsed. Kept for the browser tab's session.
  const treeKey = `trace.caseTree.${projectKey}`;
  const [openFolders, setOpenFolders] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(sessionStorage.getItem(treeKey) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(treeKey, JSON.stringify([...openFolders]));
    } catch {
      /* storage full or blocked: the tree still works, it just isn't remembered */
    }
  }, [treeKey, openFolders]);
  const toggleFolder = useCallback(
    (path: string, open?: boolean) =>
      setOpenFolders((s) => {
        const want = open ?? !s.has(path);
        if (want === s.has(path)) return s;
        const n = new Set(s);
        if (want) n.add(path);
        else n.delete(path);
        return n;
      }),
    [],
  );
  const [treeFind, setTreeFind] = useState('');
  const treeQ = treeFind.trim().toLowerCase();
  const treeShown = useMemo(() => (treeQ ? matching(tree, treeQ) : tree), [tree, treeQ]);
  // While searching the tree, every folder on the way to a match is open.
  const isOpen = useCallback((p: string) => !!treeQ || openFolders.has(p), [treeQ, openFolders]);
  const allParents = useMemo(() => parents(tree), [tree]);
  // Sections in the list on the right that the person folded away.
  const [foldedGroups, setFoldedGroups] = useState<Set<string>>(new Set());
  const pickFolder = (p: string | null) => {
    setFolder(p);
    if (p) setOpenFolders((s) => (ancestors(p).every((a) => s.has(a)) ? s : new Set([...s, ...ancestors(p)])));
  };
  const [adding, setAdding] = useState(false);
  const [open, setOpenCase] = useState(start);
  const [find, setFind] = useState('');
  const [status, setStatus] = useState<CaseStatus | ''>('');
  const [rules, setRules] = useState<CaseRules | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [deleted, setDeleted] = useState<TestCaseRow[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const [t, c, d] = await Promise.all([api.features(projectKey), api.caseList(projectKey), api.caseList(projectKey, true)]);
    setTree(t);
    setCases(c);
    setDeleted(d);
  }, [api, projectKey]);
  useEffect(() => {
    load();
    api.caseRules(projectKey).then(setRules, () => setRules(null));
  }, [api, projectKey, load]);

  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    return (showDeleted ? deleted : cases).filter(
      (c) =>
        (folder === null || (folder === '' ? !c.feature : c.feature === folder || c.feature.startsWith(`${folder} > `))) &&
        (!q || `${c.ref} ${c.title}`.toLowerCase().includes(q)) &&
        (showDeleted || (status ? c.status === status : c.status !== 'deprecated')),
    );
  }, [cases, deleted, showDeleted, folder, find, status]);
  // The list's order, for the case page's previous and next arrows.
  const order = useMemo(() => {
    const m = new Map<string, TestCaseRow[]>();
    for (const c of shown) {
      const k = c.feature || NO_FEATURE;
      const list = m.get(k);
      if (list) list.push(c);
      else m.set(k, [c]);
    }
    return [...m.values()].flat().map((c) => c.ref);
  }, [shown]);
  const at = order.indexOf(open);
  const allShown = shown.length > 0 && shown.every((c) => chosen.has(c.ref));
  const toggle = (ref: string) =>
    setChosen((c) => {
      const n = new Set(c);
      if (n.has(ref)) n.delete(ref);
      else n.add(ref);
      return n;
    });
  const bulk = async (action: BulkCaseAction, extra: { feature?: string; type?: string; priority?: string } = {}) => {
    setError('');
    setNote('');
    try {
      const r = await api.bulkCases(projectKey, { caseRefs: [...chosen], action, ...extra });
      const verb: Record<BulkCaseAction, string> = { move: tr('Moved'), copy: tr('Copied'), update: tr('Changed'), delete: tr('Deleted'), undelete: tr('Restored') };
      setNote(tr(`${verb[action]} ${r.cases} case${r.cases === 1 ? '' : 's'}${r.created.length ? `: new ${r.created.join(', ')}` : ''}.`));
      setChosen(new Set());
      if (action === 'delete' || action === 'undelete') setOpenCase('');
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const download = async () => {
    try {
      const blob = await api.csv(`/projects/${projectKey}/cases.csv`);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${projectKey}-test-cases.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const counts = useMemo(() => {
    const m: Partial<Record<CaseStatus, number>> = {};
    for (const c of cases) m[c.status] = (m[c.status] ?? 0) + 1;
    return m;
  }, [cases]);
  // A big project has thousands of cases; the list draws a page of them and more on request.
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [folder, find, status, showDeleted]);
  const groups = useMemo(() => {
    const m = new Map<string, TestCaseRow[]>();
    for (const c of shown) {
      const k = c.feature || NO_FEATURE;
      const list = m.get(k);
      if (list) list.push(c);
      else m.set(k, [c]);
    }
    const out: [string, TestCaseRow[], number][] = [];
    let left = limit;
    for (const [name, list] of m) {
      if (left <= 0) break;
      out.push([name, list.slice(0, left), list.length]);
      left -= list.length;
    }
    return out;
  }, [shown, limit]);

  return (
    <div className="cases-view">
      <aside className="tile folders">
        <button className={`folder all ${folder === null ? 'on' : ''}`} onClick={() => pickFolder(null)}>
          <Icon name="list" /> <span className="folder-name">All test cases</span>
          <span className="count">{cases.length}</span>
        </button>
        {tree.length > 0 && (
          <div className="tree-tools">
            <input
              className="tree-find"
              placeholder="Find a section"
              value={treeFind}
              aria-label="Find a section"
              onChange={(e) => setTreeFind(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setTreeFind('')}
            />
            {allParents.length > 0 && !treeQ && (
              <>
                <button className="link" title="Open every section" onClick={() => setOpenFolders(new Set(allParents))}>
                  Expand all
                </button>
                <button className="link" title="Close every section" disabled={!openFolders.size} onClick={() => setOpenFolders(new Set())}>
                  Collapse all
                </button>
              </>
            )}
          </div>
        )}
        <Tree nodes={treeShown} selected={folder} onPick={pickFolder} expanded={isOpen} onToggle={toggleFolder} />
        {treeQ && !treeShown.length && <p className="meta tree-empty">No section matches “{treeFind.trim()}”.</p>}
      </aside>
      <div className="cases-main">
        <div className="cases-bar">
          <input className="find" placeholder="Filter cases" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Filter test cases" />
          <select value={status} disabled={showDeleted} onChange={(e) => setStatus(e.target.value as CaseStatus | '')} aria-label="Status">
            <option value="">Active cases</option>
            {(Object.keys(CASE_STATUS_NAMES) as CaseStatus[]).map((st) => (
              <option key={st} value={st}>
                {CASE_STATUS_NAMES[st]} ({counts[st] ?? 0})
              </option>
            ))}
          </select>
          {rules?.requireReview && (counts.review ?? 0) > 0 && (
            <button className="link" onClick={() => setStatus('review')}>
              {counts.review} waiting for review
            </button>
          )}
          <label className="toggle-deleted" title="TestRail's Display Deleted Test Cases">
            <input
              type="checkbox"
              checked={showDeleted}
              onChange={() => (setShowDeleted(!showDeleted), setChosen(new Set()), setOpenCase(''))}
            />{' '}
            Show deleted ({deleted.length})
          </label>
          <span className="spacer" />
          <button className="ghost" onClick={() => onMap(folder ?? '')} title="These test cases as a mind map">
            <Icon name="subtask" /> Mind map
          </button>
          <button className="ghost" onClick={download} title="All test cases as CSV, with steps and expected results">
            Export CSV
          </button>
          {canAdd && !showDeleted && (
            <button className="primary" onClick={() => (setAdding(!adding), setOpenCase(''))}>
              <Icon name="plus" /> Add test case
            </button>
          )}
        </div>
        {canAdd && chosen.size > 0 && (
          <CaseBulkBar
            count={chosen.size}
            deletedView={showDeleted}
            folders={paths(tree)}
            onAction={bulk}
            onClear={() => setChosen(new Set())}
          />
        )}
        {note && <p className="meta bulk-note">{note}</p>}
        {error && <p className="error">{error}</p>}
        {adding && (
          <CaseEditor
            key={folder ?? ''}
            api={api}
            projectKey={projectKey}
            folder={folder ?? ''}
            folders={paths(tree)}
            rules={rules}
            onCancel={() => setAdding(false)}
            onSaved={(c) => {
              setAdding(false);
              setOpenCase(c.ref);
              load();
            }}
          />
        )}
        {open && (
          <CaseView
            key={open}
            api={api}
            projectKey={projectKey}
            caseRef={open}
            folders={paths(tree)}
            rules={rules}
            me={me}
            canManage={canAdd}
            canApprove={canApprove}
            onChanged={load}
            onOpen={onOpen}
            position={at >= 0 ? `${at + 1} of ${order.length}` : undefined}
            onStep={
              order.length > 1
                ? (dir) => setOpenCase(order[(Math.max(at, 0) + dir + order.length) % order.length])
                : undefined
            }
          />
        )}
        <section className="tile">
          {canAdd && shown.length > 0 && (
            <label className="select-all">
              <input type="checkbox" checked={allShown} onChange={() => setChosen(allShown ? new Set() : new Set(shown.map((c) => c.ref)))} /> Select all
              shown ({shown.length})
            </label>
          )}
          {groups.map(([name, list, total]) => (
            <div key={name} className={`case-group ${foldedGroups.has(name) ? 'folded' : ''}`}>
              <h4>
                <button
                  className="group-toggle"
                  aria-expanded={!foldedGroups.has(name)}
                  title={foldedGroups.has(name) ? 'Show these cases' : 'Hide these cases'}
                  onClick={() =>
                    setFoldedGroups((s) => {
                      const n = new Set(s);
                      if (n.has(name)) n.delete(name);
                      else n.add(name);
                      return n;
                    })
                  }
                >
                  <span className={`twisty ${foldedGroups.has(name) ? '' : 'open'}`}>
                    <Icon name="chevron" />
                  </span>
                  <Icon name="folder" /> {name} <span className="count">{total}</span>
                </button>
              </h4>
              {!foldedGroups.has(name) && (
              <table className="results compact case-table">
                <tbody>
                  {list.map((c) => (
                    <tr
                      key={c.ref}
                      className={`${open === c.ref ? 'selected' : ''} ${chosen.has(c.ref) ? 'chosen' : ''}`}
                      onClick={() => (setOpenCase(c.ref), setAdding(false))}
                    >
                      {canAdd && (
                        <td className="pick" onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" checked={chosen.has(c.ref)} onChange={() => toggle(c.ref)} aria-label={`Select ${c.ref}`} />
                        </td>
                      )}
                      <td className="mono id">{c.ref}</td>
                      <td className="case-name">
                        {c.title}
                        {c.automation_key && <span className="badge">Automated</span>}
                        {c.data_table && <span className="badge" title="Repeats for each row of its test data">{c.data_table.rows.length} rows</span>}
                      </td>
                      <td className="case-type">{tr(cap(c.case_type))}</td>
                      <td className="case-prio">
                        <span className={`prio ${c.priority}`}>{tr(cap(c.priority))}</span>
                      </td>
                      <td className="case-st">
                        <CaseStatusPill status={c.status} />
                      </td>
                      <td className="refs">
                        {c.items.map((r) => (
                          <span key={r} className="chip small">
                            {r}
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              )}
            </div>
          ))}
          {shown.length > limit && (
            <button className="show-more" onClick={() => setLimit((l) => l + PAGE)}>
              Show {Math.min(PAGE, shown.length - limit)} more of {shown.length - limit} left
            </button>
          )}
          {!shown.length && (
            <p className="meta">
              {showDeleted ? 'No deleted test cases here.' : 'No test cases here yet. Add one, or import them from TestRail in Project settings.'}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

/** The toolbar for selected cases: move or copy to a section, change type or priority, delete or restore. */
function CaseBulkBar({
  count, deletedView, folders, onAction, onClear,
}: {
  count: number;
  deletedView: boolean;
  folders: string[];
  onAction: (action: BulkCaseAction, extra?: { feature?: string; type?: string; priority?: string }) => void;
  onClear: () => void;
}) {
  const [mode, setMode] = useState<'' | 'move' | 'copy'>('');
  const [section, setSection] = useState('');
  return (
    <div className="bulk-bar" role="toolbar" aria-label="Selected test cases">
      <b>{count} selected</b>
      {deletedView ? (
        <button className="primary" onClick={() => onAction('undelete')}>
          Restore
        </button>
      ) : (
        <>
          <button className={mode === 'move' ? 'on' : ''} onClick={() => setMode(mode === 'move' ? '' : 'move')}>
            Move to…
          </button>
          <button className={mode === 'copy' ? 'on' : ''} onClick={() => setMode(mode === 'copy' ? '' : 'copy')}>
            Copy to…
          </button>
          {mode && (
            <form
              className="inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                onAction(mode, { feature: section.trim() });
                setMode('');
              }}
            >
              <input list="case-sections" value={section} placeholder="Section, such as Checkout > Mobile" aria-label="Section" onChange={(e) => setSection(e.target.value)} autoFocus />
              <datalist id="case-sections">
                {folders.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
              <button className="primary">{mode === 'move' ? 'Move' : 'Copy'}</button>
            </form>
          )}
          <select value="" aria-label="Set type" onChange={(e) => e.target.value && onAction('update', { type: e.target.value })}>
            <option value="">Type…</option>
            {CASE_TYPES.map((t) => (
              <option key={t} value={t}>
                {cap(t)}
              </option>
            ))}
          </select>
          <select value="" aria-label="Set priority" onChange={(e) => e.target.value && onAction('update', { priority: e.target.value })}>
            <option value="">Priority…</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {cap(p)}
              </option>
            ))}
          </select>
          <button className="danger-link" onClick={() => onAction('delete')} title="Deleted cases can be restored from Show deleted">
            Delete
          </button>
        </>
      )}
      <span className="spacer" />
      <button className="link" onClick={onClear}>
        Clear
      </button>
    </div>
  );
}

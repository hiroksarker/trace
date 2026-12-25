import { tr } from './i18n';
import { useEffect, useState } from 'react';
import { STATUSES, type Api, type IssueType, type Status, type WorkflowState } from './api';
import { MultiPick } from './Pickers';

interface Row {
  id?: string;
  name: string;
  stage: Status;
  items: number;
  itemTypes: string[];
  side: boolean;
  /** Set when the row is removed: the status its items move to. */
  removed?: boolean;
  moveTo?: string;
}

const STAGE_HINT: Record<Status, string> = {
  backlog: tr('not planned yet'),
  todo: tr('planned, not started'),
  in_progress: tr('being built'),
  in_review: 'review, QA or UAT',
  done: tr('finished, shipped or closed'),
};

/**
 * Edits a project's own statuses: names, order, and the stage each belongs to. The stage
 * drives readiness, dashboards and agents; the name is what people see on the board.
 */
export function WorkflowEditor({ api, projectKey }: { api: Api; projectKey: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [saved, setSaved] = useState<WorkflowState[]>([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [types, setTypes] = useState<IssueType[]>([]);
  const reset = (flow: WorkflowState[]) => {
    setSaved(flow);
    setRows(flow.map((s) => ({ id: s.id, name: s.name, stage: s.stage, items: s.items, itemTypes: s.item_types ?? [], side: !!s.side })));
  };
  useEffect(() => {
    api.workflow(projectKey).then(reset, (e) => setError(e.message));
    api.issueTypes(projectKey).then(setTypes, () => setTypes([]));
  }, [api, projectKey]);
  if (!rows) return error ? <p className="error">{error}</p> : null;

  const live = rows.filter((r) => !r.removed);
  const patch = (i: number, p: Partial<Row>) => (setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r))), setNote(''));
  const swap = (i: number, j: number) => {
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    setRows(next);
  };
  const dirty =
    rows.some((r) => r.removed || !r.id) ||
    live.length !== saved.length ||
    live.some(
      (r, i) =>
        r.id !== saved[i]?.id || r.name !== saved[i].name || r.stage !== saved[i].stage || r.side !== !!saved[i].side ||
        [...r.itemTypes].sort().join() !== [...(saved[i].item_types ?? [])].sort().join(),
    );
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const moves = Object.fromEntries(rows.filter((r) => r.removed && r.id && r.moveTo).map((r) => [r.id!, r.moveTo!]));
      reset(
        await api.setWorkflow(
          projectKey,
          live.map(({ id, name, stage, itemTypes, side }) => ({ ...(id ? { id } : {}), name, stage, itemTypes, side })),
          moves,
        ),
      );
      setNote(tr('Saved. The board shows the new columns.'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="tile wide workflow">
      <h3>Workflow</h3>
      <p className="meta">
        Your statuses, in board order. Each one sits in a stage, which readiness, dashboards and agents use; name them the way
        your team works, such as Ready for QA, UAT or Ready for deploy. Search them with <span className="mono">state = "Ready for QA"</span>.
      </p>
      <p className="meta">
        <b>Used by</b> keeps a status for some issue types, such as Resolved for a Bug-subtask or Ready for UAT for stories and bugs.
        A <b>side status</b> (Blocked, Input Needed, On Hold, Abandoned) can be reached from any status, and the item can go back to
        where it was.
      </p>
      <div className="wf-rows">
        {rows.map((r, i) =>
          r.removed ? (
            <div key={r.id ?? i} className="wf-row removed">
              <span className="wf-name gone">{tr(r.name)}</span>
              <span className="meta">
                removed{r.items > 0 && ', its '}
                {r.items > 0 && (
                  <>
                    {r.items} item(s) move to{' '}
                    <select value={r.moveTo ?? ''} onChange={(e) => patch(i, { moveTo: e.target.value })}>
                      <option value="" disabled>
                        pick a status
                      </option>
                      {live.map((l) => (
                        <option key={l.id ?? l.name} value={l.id ?? l.name}>
                          {tr(l.name)}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </span>
              <span className="spacer" />
              <button className="link" onClick={() => patch(i, { removed: false, moveTo: undefined })}>
                Undo
              </button>
            </div>
          ) : (
            <div key={r.id ?? `new-${i}`} className="wf-row">
              <i className={`stage-dot ${r.stage}`} />
              <input className="wf-name" value={r.name} maxLength={60} aria-label="Status name" onChange={(e) => patch(i, { name: e.target.value })} />
              <select value={r.stage} aria-label="Stage" onChange={(e) => patch(i, { stage: e.target.value as Status })} title={STAGE_HINT[r.stage]}>
                {STATUSES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} stage
                  </option>
                ))}
              </select>
              <MultiPick
                label={`Issue types that use ${r.name}`}
                options={types.map((t) => ({ id: t.id, name: tr(t.name) }))}
                value={r.itemTypes}
                none="All types"
                onChange={(itemTypes) => patch(i, { itemTypes })}
              />
              <label className="wf-side" title="Open from any status; the item can go back where it came from">
                <input type="checkbox" checked={r.side} onChange={(e) => patch(i, { side: e.target.checked })} /> Side status
              </label>
              <span className="meta wf-count">{r.id ? `${r.items} item${r.items === 1 ? '' : 's'}` : 'new'}</span>
              <span className="spacer" />
              <button className="icon-btn" disabled={i === 0} onClick={() => swap(i, i - 1)} aria-label="Move up">
                ↑
              </button>
              <button className="icon-btn" disabled={i === rows.length - 1} onClick={() => swap(i, i + 1)} aria-label="Move down">
                ↓
              </button>
              <button
                className="link danger"
                disabled={live.length === 1}
                onClick={() => (r.id ? patch(i, { removed: true }) : setRows(rows.filter((_, j) => j !== i)))}
              >
                Remove
              </button>
            </div>
          ),
        )}
      </div>
      <div className="actions">
        <button onClick={() => setRows([...rows, { name: 'New status', stage: 'in_review', items: 0, itemTypes: [], side: false }])}>Add a status</button>
        <span className="spacer" />
        {dirty && (
          <button onClick={() => reset(saved)} disabled={busy}>
            Cancel
          </button>
        )}
        <button className="primary" disabled={!dirty || busy} onClick={save}>
          {busy ? 'Saving…' : 'Save workflow'}
        </button>
      </div>
      {note && <p className="meta ok">{note}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

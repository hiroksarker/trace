import { tr } from './i18n';
import { useEffect, useState } from 'react';
import type { Api, Board, WorkflowState } from './api';

interface Col {
  name: string;
  /** Status ids. */
  states: string[];
  /** A WIP limit; null for none. */
  wip?: number | null;
}

/**
 * Jira's board settings: a board's name, its filter (TQL inside the project) and its columns,
 * each holding one or more statuses. A status in no column keeps its items off the board.
 * With no board, it creates one.
 */
export function BoardSettings({
  api, projectKey, board, workflow, canRemove, onClose, onSaved, onRemoved,
}: {
  api: Api;
  projectKey: string;
  board: Board | null;
  workflow: WorkflowState[];
  canRemove: boolean;
  onClose: () => void;
  onSaved: (b: Board) => void;
  onRemoved: () => void;
}) {
  const [name, setName] = useState(board?.name ?? '');
  const [query, setQuery] = useState(board?.query ?? '');
  const [custom, setCustom] = useState(board?.custom ?? false);
  const [mode, setMode] = useState<Board['mode']>(board?.mode ?? 'scrum');
  const [cols, setCols] = useState<Col[]>(
    board?.custom
      ? board.columns.map((c) => ({ name: c.name, states: c.states.map((s) => s.id), wip: c.wip ?? null }))
      : workflow.map((s) => ({ name: s.name, states: [s.id] })),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  const columnOf = (stateId: string) => cols.findIndex((c) => c.states.includes(stateId));
  const unmapped = workflow.filter((s) => columnOf(s.id) < 0);
  const patch = (i: number, p: Partial<Col>) => setCols(cols.map((c, j) => (j === i ? { ...c, ...p } : c)));
  // A status sits in one column: picking it here takes it out of the other.
  const toggle = (i: number, id: string) =>
    setCols(
      cols.map((c, j) =>
        j === i
          ? { ...c, states: c.states.includes(id) ? c.states.filter((x) => x !== id) : [...c.states, id] }
          : { ...c, states: c.states.filter((x) => x !== id) },
      ),
    );
  const swap = (i: number, j: number) => {
    const next = [...cols];
    [next[i], next[j]] = [next[j], next[i]];
    setCols(next);
  };

  const save = async () => {
    setBusy(true);
    setError('');
    const body = { name: name.trim(), query: query.trim(), mode, columns: custom ? cols : null };
    try {
      onSaved(board ? await api.updateBoard(projectKey, board.id, body) : await api.createBoard(projectKey, body));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!board) return;
    setBusy(true);
    try {
      await api.removeBoard(projectKey, board.id);
      onRemoved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal board-settings"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h2>{board ? 'Board settings' : 'Create board'}</h2>
        <label>
          Name
          <input value={name} maxLength={80} autoFocus={!board} placeholder="QA board" onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Filter
          <input
            className="mono"
            value={query}
            maxLength={2000}
            placeholder='type = bug OR issuetype = "QA Subtask"'
            onChange={(e) => setQuery(e.target.value)}
          />
          <span className="hint">Which of {projectKey}'s work shows, as a search. Leave empty for all of it.</span>
        </label>

        <div className="bs-mode" role="radiogroup" aria-label="Board type">
          <span className="bs-label">Shows</span>
          <label className="radio">
            <input type="radio" checked={mode === 'scrum'} onChange={() => setMode('scrum')} /> The running sprint (scrum)
          </label>
          <label className="radio">
            <input type="radio" checked={mode === 'kanban'} onChange={() => setMode('kanban')} /> Open work in any sprint (kanban)
          </label>
        </div>

        <div className="bs-mode" role="radiogroup" aria-label="Columns">
          <span className="bs-label">Columns</span>
          <label className="radio">
            <input type="radio" checked={!custom} onChange={() => setCustom(false)} /> One per status
          </label>
          <label className="radio">
            <input type="radio" checked={custom} onChange={() => setCustom(true)} /> Our own columns
          </label>
        </div>

        {custom && (
          <div className="bs-cols">
            {cols.map((c, i) => (
              <div key={i} className="bs-col">
                <div className="bs-col-head">
                  <input value={c.name} maxLength={40} aria-label="Column name" onChange={(e) => patch(i, { name: e.target.value })} />
                  <input
                    type="number"
                    className="num-input"
                    min={1}
                    max={999}
                    placeholder="WIP"
                    title="WIP limit: the board warns when the column holds more"
                    aria-label={`WIP limit for ${c.name}`}
                    value={c.wip ?? ''}
                    onChange={(e) => patch(i, { wip: e.target.value ? Number(e.target.value) : null })}
                  />
                  <button type="button" className="icon-btn" disabled={i === 0} onClick={() => swap(i, i - 1)} aria-label="Move left">
                    ↑
                  </button>
                  <button type="button" className="icon-btn" disabled={i === cols.length - 1} onClick={() => swap(i, i + 1)} aria-label="Move right">
                    ↓
                  </button>
                  <button type="button" className="link danger" disabled={cols.length === 1} onClick={() => setCols(cols.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                </div>
                <div className="bs-states">
                  {workflow.map((s) => {
                    const at = columnOf(s.id);
                    return (
                      <button
                        type="button"
                        key={s.id}
                        className={`bs-state ${at === i ? 'on' : at >= 0 ? 'other' : ''}`}
                        title={at === i ? 'In this column' : at >= 0 ? `In ${cols[at].name}; pick to move it here` : 'Not on the board'}
                        onClick={() => toggle(i, s.id)}
                      >
                        <i className={`stage-dot ${s.stage}`} />
                        {tr(s.name)}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="bs-foot">
              <button type="button" onClick={() => setCols([...cols, { name: `Column ${cols.length + 1}`, states: [] }])} disabled={cols.length >= 30}>
                Add a column
              </button>
              <span className="meta">
                {unmapped.length
                  ? `Not on this board: ${unmapped.map((s) => s.name).join(', ')}`
                  : 'Every status is on this board.'}
              </span>
            </div>
          </div>
        )}

        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          {board && (
            <button type="button" className="link danger bs-remove" disabled={busy || !canRemove} title={canRemove ? '' : 'A project keeps at least one board'} onClick={remove}>
              Remove board
            </button>
          )}
          <span className="spacer" />
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button disabled={busy || !name.trim()}>{busy ? 'Saving…' : board ? 'Save board' : 'Create board'}</button>
        </div>
      </form>
    </div>
  );
}

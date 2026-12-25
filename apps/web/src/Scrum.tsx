import { locale, tr } from './i18n';
import { useEffect, useState } from 'react';
import {
  GOAL_OUTCOME_LABELS, can, type Api, type GoalOutcome, type ProductGoal, type Project, type SprintHistory,
} from './api';

const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const pts = (n: number) => tr(`${Math.round(n * 10) / 10} pt${n === 1 ? '' : 's'}`);

/** Closes a dialog on Escape. */
function useEscape(onClose: () => void) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
}

/**
 * The Product Goal above the backlog: the long-term objective every sprint moves toward
 * (Scrum Guide 2020). The product owner sets it, rewords it, and closes it as achieved or
 * abandoned before setting the next one; earlier goals stay as history.
 */
export function ProductGoalBar({ api, project, onChanged }: { api: Api; project: Project; onChanged: () => void }) {
  const goal = project.productGoal ?? null;
  const canManage = can(project, 'manage_releases');
  const [mode, setMode] = useState<'edit' | 'new' | 'achieved' | 'abandoned' | 'history' | null>(null);
  if (!goal && !canManage) return null;
  return (
    <section className={`pgoal${goal ? '' : ' none'}`} aria-label="Product Goal">
      <span className="pgoal-tag">Product Goal</span>
      {goal ? (
        <div className="pgoal-text">
          <p>{goal.statement}</p>
          {goal.measure && <p className="meta">Reached when: {goal.measure}</p>}
        </div>
      ) : (
        <p className="pgoal-text meta">
          No Product Goal yet. A Product Goal is the one objective the backlog works toward; each Sprint Goal is a step to it.
        </p>
      )}
      <span className="spacer" />
      <button type="button" className="link" onClick={() => setMode('history')}>History</button>
      {canManage && goal && (
        <>
          <button type="button" className="ghost" onClick={() => setMode('edit')}>Edit</button>
          <button type="button" className="ghost" onClick={() => setMode('achieved')}>Achieved</button>
          <button type="button" className="ghost" onClick={() => setMode('abandoned')}>Abandon</button>
        </>
      )}
      {canManage && !goal && <button type="button" className="primary" onClick={() => setMode('new')}>Set Product Goal</button>}
      {mode === 'history' && <GoalHistory api={api} projectKey={project.key} onClose={() => setMode(null)} />}
      {mode && mode !== 'history' && (
        <GoalDialog
          api={api}
          projectKey={project.key}
          goal={mode === 'new' ? null : goal}
          mode={mode}
          onClose={() => setMode(null)}
          onDone={(next) => {
            setMode(next ? 'new' : null);
            onChanged();
          }}
        />
      )}
    </section>
  );
}

function GoalDialog({ api, projectKey, goal, mode, onClose, onDone }: {
  api: Api;
  projectKey: string;
  goal: ProductGoal | null;
  mode: 'edit' | 'new' | 'achieved' | 'abandoned';
  onClose: () => void;
  /** `next` asks for the next goal straight away. */
  onDone: (next: boolean) => void;
}) {
  const closing = mode === 'achieved' || mode === 'abandoned';
  const [statement, setStatement] = useState(mode === 'edit' ? goal?.statement ?? '' : '');
  const [measure, setMeasure] = useState(mode === 'edit' ? goal?.measure ?? '' : '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEscape(onClose);

  const save = async (next = false) => {
    setBusy(true);
    setError('');
    try {
      if (mode === 'new') await api.createProductGoal(projectKey, { statement, measure });
      else if (mode === 'edit' && goal) await api.updateProductGoal(projectKey, goal.id, { statement, measure });
      else if (goal) await api.updateProductGoal(projectKey, goal.id, { state: mode as 'achieved' | 'abandoned', note });
      onDone(next);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal sprint-dialog" onSubmit={(e) => (e.preventDefault(), save())}>
        <h2>{mode === 'new' ? 'Set the Product Goal' : mode === 'edit' ? 'Edit the Product Goal' : mode === 'achieved' ? 'Product Goal achieved' : 'Abandon the Product Goal'}</h2>
        {closing ? (
          <>
            <p className="pgoal-quote">{goal?.statement}</p>
            <label>
              {mode === 'achieved' ? 'How you know it was reached' : 'Why it no longer makes sense'}
              <textarea value={note} rows={3} maxLength={2000} autoFocus onChange={(e) => setNote(e.target.value)} />
            </label>
          </>
        ) : (
          <>
            <p className="meta">
              One objective for the product that the backlog works toward. The team finishes it (or the product owner abandons it) before taking on the next.
            </p>
            <label>
              Product Goal
              <textarea
                value={statement}
                rows={3}
                maxLength={1000}
                required
                autoFocus
                placeholder="Shoppers can pay at the kiosk without staff help"
                onChange={(e) => setStatement(e.target.value)}
              />
            </label>
            <label>
              <span>How you'll know it is reached <span className="meta">(optional)</span></span>
              <input value={measure} maxLength={1000} placeholder="80% of kiosk orders paid without a staff override" onChange={(e) => setMeasure(e.target.value)} />
            </label>
          </>
        )}
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <span className="spacer" />
          <button type="button" onClick={onClose}>Cancel</button>
          {closing && (
            <button type="button" disabled={busy} onClick={() => save(true)}>
              {mode === 'achieved' ? 'Achieved, set the next goal' : 'Abandon and set a new goal'}
            </button>
          )}
          <button className="primary" disabled={busy || (!closing && !statement.trim())}>
            {mode === 'achieved' ? 'Mark achieved' : mode === 'abandoned' ? 'Abandon goal' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}

function GoalHistory({ api, projectKey, onClose }: { api: Api; projectKey: string; onClose: () => void }) {
  const [goals, setGoals] = useState<ProductGoal[] | null>(null);
  const [error, setError] = useState('');
  useEscape(onClose);
  useEffect(() => {
    api.productGoals(projectKey).then((g) => setGoals([...(g.active ? [g.active] : []), ...g.history]), (e) => setError((e as Error).message));
  }, [api, projectKey]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal sprint-dialog" role="dialog" aria-label="Product Goal history">
        <h2>Product Goals</h2>
        {error && <p className="error">{error}</p>}
        {!goals && !error && <p className="meta">Loading…</p>}
        {goals && !goals.length && <p className="meta">No Product Goal has been set yet.</p>}
        <ol className="pgoal-history">
          {goals?.map((g) => (
            <li key={g.id}>
              <span className={`pgoal-state ${g.state}`}>{g.state === 'active' ? 'Current' : g.state === 'achieved' ? 'Achieved' : 'Abandoned'}</span>
              <div>
                <p>{g.statement}</p>
                <p className="meta">
                  Set {day(g.created_at)}{g.closed_at && ` · closed ${day(g.closed_at)}`}
                  {g.sprints ? ` · ${g.sprints} sprint${g.sprints === 1 ? '' : 's'}` : ''}
                </p>
                {g.note && <p className="meta">{g.note}</p>}
              </div>
            </li>
          ))}
        </ol>
        <div className="modal-actions">
          <span className="spacer" />
          <button type="button" className="primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

/** The Sprint Review's question: was the Sprint Goal met, and what did stakeholders say? */
export function SprintReviewFields({ goal, outcome, notes, onOutcome, onNotes }: {
  goal: string;
  outcome: GoalOutcome | null;
  notes: string;
  onOutcome: (o: GoalOutcome) => void;
  onNotes: (n: string) => void;
}) {
  return (
    <fieldset className="review-box">
      <legend>Sprint Review</legend>
      {goal ? <p className="pgoal-quote">{goal}</p> : <p className="meta">This sprint had no Sprint Goal.</p>}
      <div className="outcome-pick" role="radiogroup" aria-label="Was the Sprint Goal met?">
        {(Object.keys(GOAL_OUTCOME_LABELS) as GoalOutcome[]).map((o) => (
          <label key={o} className={`outcome ${o}${outcome === o ? ' on' : ''}`}>
            <input type="radio" name="goal-outcome" checked={outcome === o} onChange={() => onOutcome(o)} />
            {GOAL_OUTCOME_LABELS[o]}
          </label>
        ))}
      </div>
      <label>
        <span>What was shown and what stakeholders said <span className="meta">(optional)</span></span>
        <textarea
          value={notes}
          rows={3}
          maxLength={4000}
          placeholder="Demoed kiosk payments to ops. They want a receipt by email; added to the backlog."
          onChange={(e) => onNotes(e.target.value)}
        />
      </label>
    </fieldset>
  );
}

/**
 * The Sprint Retrospective: what went well, what to improve, and the improvements the team
 * commits to. Each improvement becomes a task (labelled retro-action) in the next sprint.
 */
export function RetroForm({ api, projectKey, sprint, nextSprint, onSkip, onDone }: {
  api: Api;
  projectKey: string;
  sprint: { id: string; name: string };
  /** Where improvements go by default. */
  nextSprint: string | null;
  onSkip: () => void;
  onDone: (created: number) => void;
}) {
  const [wentWell, setWentWell] = useState('');
  const [improve, setImprove] = useState('');
  const [actions, setActions] = useState('');
  const [to, setTo] = useState<'next' | 'backlog'>(nextSprint ? 'next' : 'backlog');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lines = actions.split('\n').filter((l) => l.trim()).length;
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api.sprintRetro(projectKey, sprint.id, { wentWell, improve, actions, actionsTo: to });
      onDone(r.created.length);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="retro-form">
      <p className="meta">
        Inspect how {sprint.name} went for people, process and tools, and pick the few improvements the team will act on next sprint.
      </p>
      <div className="retro-cols">
        <label>
          What went well
          <textarea value={wentWell} rows={4} maxLength={4000} autoFocus onChange={(e) => setWentWell(e.target.value)} />
        </label>
        <label>
          What to improve
          <textarea value={improve} rows={4} maxLength={4000} onChange={(e) => setImprove(e.target.value)} />
        </label>
      </div>
      <label>
        <span>Improvements we commit to <span className="meta">(one per line; each becomes a task)</span></span>
        <textarea
          value={actions}
          rows={3}
          maxLength={4000}
          placeholder={'Write the failing test before the fix\nReview pull requests within one working day'}
          onChange={(e) => setActions(e.target.value)}
        />
      </label>
      {lines > 0 && (
        <label className="retro-to">
          Put {lines === 1 ? 'it' : `the ${lines} tasks`} in
          <select value={to} onChange={(e) => setTo(e.target.value as 'next' | 'backlog')}>
            {nextSprint && <option value="next">{nextSprint}</option>}
            <option value="backlog">The backlog</option>
          </select>
        </label>
      )}
      {error && <p className="error">{error}</p>}
      <div className="modal-actions">
        <span className="spacer" />
        <button type="button" onClick={onSkip}>Later</button>
        <button type="button" className="primary" disabled={busy || !(wentWell.trim() || improve.trim() || lines)} onClick={save}>
          Save retrospective
        </button>
      </div>
    </div>
  );
}

/** Holds the retrospective of a sprint already complete, from the past sprints list. */
function RetroDialog({ api, projectKey, sprint, nextSprint, onClose, onDone }: {
  api: Api;
  projectKey: string;
  sprint: { id: string; name: string };
  nextSprint: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  useEscape(onClose);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal sprint-dialog" role="dialog" aria-label={`${sprint.name} retrospective`}>
        <h2>{sprint.name} retrospective</h2>
        <RetroForm api={api} projectKey={projectKey} sprint={sprint} nextSprint={nextSprint} onSkip={onClose} onDone={onDone} />
      </div>
    </div>
  );
}

/**
 * Completed sprints at the foot of the backlog: each one's goal and the review's verdict, points
 * done, what stakeholders said, and whether the retrospective's improvements got done.
 */
export function SprintHistoryList({ api, project, refresh, nextSprint, onOpen, onChanged }: {
  api: Api;
  project: Project;
  refresh: number;
  nextSprint: string | null;
  onOpen: (ref: string) => void;
  /** After a retrospective adds improvement tasks. */
  onChanged: () => void;
}) {
  const [list, setList] = useState<SprintHistory[] | null>(null);
  const [open, setOpen] = useState(() => localStorage.getItem(`trace.backlog.history.${project.key}`) === 'open');
  const [retro, setRetro] = useState<SprintHistory | null>(null);
  const [reload, setReload] = useState(0);
  const canRetro = can(project, 'edit_items');
  useEffect(() => localStorage.setItem(`trace.backlog.history.${project.key}`, open ? 'open' : 'closed'), [open, project.key]);
  useEffect(() => {
    api.sprintHistory(project.key).then(setList, () => setList([]));
  }, [api, project.key, refresh, reload]);
  if (!list?.length) return null;
  const met = list.filter((s) => s.goal_outcome === 'met').length;
  const judged = list.filter((s) => s.goal_outcome).length;
  const actions = list.flatMap((s) => s.retro?.actions ?? []);
  const actionsDone = actions.filter((a) => a.status === 'done').length;
  return (
    <section className="bl-section sprint-history">
      <header className="bl-head">
        <button className="ghost icon-only bl-fold" aria-expanded={open} aria-label={open ? 'Hide past sprints' : 'Show past sprints'} onClick={() => setOpen((o) => !o)}>
          <span className={`chev${open ? '' : ' turned'}`} aria-hidden>▾</span>
        </button>
        <h3>Past sprints</h3>
        <span className="bl-count">({list.length})</span>
        {judged > 0 && <span className="meta">Sprint Goal met in {met} of the last {judged}</span>}
        {actions.length > 0 && <span className="meta">· {actionsDone} of {actions.length} retro improvements done</span>}
      </header>
      {open && (
        <ol className="history-list">
          {list.map((s) => (
            <li key={s.id}>
              <div className="history-head">
                <strong>{s.name}</strong>
                {s.goal_outcome ? (
                  <span className={`outcome-chip ${s.goal_outcome}`}>{GOAL_OUTCOME_LABELS[s.goal_outcome]}</span>
                ) : (
                  <span className="outcome-chip none">Not reviewed</span>
                )}
                {s.committedPoints !== null && (
                  <span className="meta">{pts(s.completedPoints ?? 0)} of {pts(s.committedPoints)} · {s.completedItems} done, {s.carriedItems} carried</span>
                )}
                <span className="spacer" />
                {!s.retro && canRetro && <button type="button" onClick={() => setRetro(s)}>Hold retrospective</button>}
              </div>
              {s.goal && <p className="bl-goal"><span>Goal</span>{s.goal}</p>}
              {s.review_notes && <p className="history-note"><span>Review</span>{s.review_notes}</p>}
              {s.retro && (
                <div className="history-retro">
                  {s.retro.wentWell && <p><span>Went well</span>{s.retro.wentWell}</p>}
                  {s.retro.improve && <p><span>To improve</span>{s.retro.improve}</p>}
                  {s.retro.actions.length > 0 && (
                    <ul>
                      {s.retro.actions.map((a) => (
                        <li key={a.ref} className={a.status === 'done' ? 'done' : ''}>
                          <button className="link ref" onClick={() => onOpen(a.ref)}>{a.ref}</button> {a.title ?? '(removed)'}
                          {a.status && <span className={`bl-state stage-${a.status}`}>{a.state ?? a.status.replace('_', ' ')}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {retro && (
        <RetroDialog
          api={api}
          projectKey={project.key}
          sprint={retro}
          nextSprint={nextSprint}
          onClose={() => setRetro(null)}
          onDone={() => (setRetro(null), setReload((n) => n + 1), onChanged())}
        />
      )}
    </section>
  );
}

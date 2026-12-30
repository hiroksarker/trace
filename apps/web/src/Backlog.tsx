import { locale, tr } from './i18n';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  can, REFINEMENT_LABELS, type Api, type BacklogFacets, type BacklogFilters, type GoalOutcome, type Member, type Project, type Sprint,
  type SprintHistory, type SprintReport, type WorkItem,
} from './api';
import { Icon } from './icons';
import { ProductGoalBar, RetroForm, SprintHistoryList, SprintReviewFields } from './Scrum';
import { Priority } from './ui';

/** Backlog items loaded at a time; sprints always load whole. */
const PAGE = 100;

/** The sizes teams pick from, as on a planning-poker deck. */
export const POINT_SCALE = [0, 0.5, 1, 2, 3, 5, 8, 13, 20, 40];

const DAY = 86_400_000;
const todayIso = () => new Date().toISOString().slice(0, 10);
const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const shortDay = (d: string | null | undefined) =>
  d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString(locale ?? 'en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
/** Whole days from today to the sprint's end, counting today; negative once it is over. */
export const daysLeft = (ends: string | null | undefined) =>
  ends ? Math.ceil((Date.parse(`${ends}T23:59:59Z`) - Date.now()) / DAY) : null;
const pts = (n: number) => tr(`${Math.round(n * 10) / 10} pt${n === 1 ? '' : 's'}`);
export const pointsOf = (list: WorkItem[]) => list.reduce((n, i) => n + (i.story_points ?? 0), 0);

/** The verdict a sprint's numbers suggest, for the review to confirm or change (as the API's suggestedOutcome). */
export function suggestedOutcome(r: SprintReport): GoalOutcome {
  const all = r.completed.length + r.carried.length;
  const share = r.committedPoints > 0 ? r.completedPoints / r.committedPoints : all ? r.completed.length / all : 0;
  if (!r.carried.length && share >= 1) return 'met';
  return share >= 0.5 ? 'partly' : 'not_met';
}

/** A chip on a backlog row that isn't ready to plan, saying what it lacks. */
export function RefinementChip({ item }: { item: WorkItem }) {
  if (!item.refinement?.length) return null;
  const why = item.refinement.map((g) => REFINEMENT_LABELS[g]).join(', ');
  return <span className="refine-chip" title={`Needs refinement: ${why}`}>Needs refinement</span>;
}

/** The next sprint's name, following the numbering already in use. */
export function nextSprintName(key: string, names: string[]) {
  let top = 0;
  for (const n of names) top = Math.max(top, Number(/(\d+)\s*$/.exec(n)?.[1] ?? 0));
  const base = names.map((n) => /^(.*?)\s*\d+\s*$/.exec(n)?.[1]).find(Boolean) ?? `${key} Sprint`;
  let name = `${base} ${top + 1}`;
  for (let i = top + 2; names.includes(name); i++) name = `${base} ${i}`;
  return name;
}

/** A sprint's dates and how long is left, in words. */
function sprintWhen(s: Sprint) {
  if (!s.starts_on && !s.ends_on) return tr('No dates yet');
  const range = `${shortDay(s.starts_on)} – ${shortDay(s.ends_on)}`;
  if (!s.active) return range;
  const left = daysLeft(s.ends_on);
  if (left === null) return range;
  const over = 1 - left;
  const rest = left > 1 ? tr(`${left} days left`) : left === 1 ? tr('last day') : tr(`${over} day${over === 1 ? '' : 's'} over`);
  return `${range} · ${rest}`;
}

/** The goal, dates and progress of the sprint on screen, with the button that completes it. */
export function SprintHeader({ sprint, items, canManage, onComplete, onEdit }: {
  sprint: Sprint;
  items: WorkItem[];
  canManage: boolean;
  onComplete: () => void;
  onEdit: () => void;
}) {
  const work = items.filter((i) => !i.subtask && i.sprint_id === sprint.id);
  // Done, or in a status the project counts as sprint-complete (such as UAT Complete).
  const done = work.filter((i) => i.sprint_done ?? i.status === 'done');
  const total = pointsOf(work);
  const donePts = pointsOf(done);
  // Points when the team sizes its work, items when it doesn't.
  const byPoints = total > 0;
  const share = byPoints ? donePts / total : work.length ? done.length / work.length : 0;
  const left = daysLeft(sprint.ends_on);
  return (
    <section className="sprint-head" aria-label={`${sprint.name} progress`}>
      <div className="sprint-head-main">
        <div className="sprint-head-title">
          <strong>{sprint.name}</strong>
          <span className={`sprint-when${left !== null && left <= 0 ? ' over' : ''}`}>{sprintWhen(sprint)}</span>
        </div>
        {sprint.goal ? (
          <p className="sprint-goal"><span>Goal</span>{sprint.goal}</p>
        ) : (
          <p className="sprint-goal none">
            No sprint goal.{' '}
            {canManage && <button className="link" onClick={onEdit}>Add one</button>}
          </p>
        )}
      </div>
      <div className="sprint-head-progress">
        <div className="sprint-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
          <i style={{ width: `${share * 100}%` }} />
        </div>
        <span className="meta">
          {byPoints ? `${pts(donePts)} of ${pts(total)} done` : `${done.length} of ${work.length} items done`}
          {byPoints && ` · ${done.length}/${work.length} items`}
        </span>
      </div>
      {canManage && (
        <div className="sprint-head-actions">
          <button className="ghost" onClick={onEdit}>Edit sprint</button>
          <button className="primary" onClick={onComplete}>Complete sprint</button>
        </div>
      )}
    </section>
  );
}

/** Starts a sprint or changes its name, goal and dates. */
export function SprintDialog({ api, projectKey, sprint, mode, items, velocity, productGoal, onClose, onDone }: {
  api: Api;
  projectKey: string;
  sprint: Sprint;
  mode: 'start' | 'edit';
  items: WorkItem[];
  velocity: number | null;
  /** The Product Goal this sprint moves toward, shown during Sprint Planning. */
  productGoal?: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  // A sprint starts today, as in Jira, and keeps the length it was planned with (two weeks if none).
  const plannedDays = sprint.starts_on && sprint.ends_on ? Math.round((Date.parse(sprint.ends_on) - Date.parse(sprint.starts_on)) / DAY) : 14;
  const start0 = mode === 'start' ? todayIso() : sprint.starts_on ?? '';
  const [name, setName] = useState(sprint.name);
  const [goal, setGoal] = useState(sprint.goal ?? '');
  const [starts, setStarts] = useState(start0);
  const [ends, setEnds] = useState(
    mode === 'start' ? plusDays(start0, plannedDays > 0 ? plannedDays : 14) : sprint.ends_on ?? '',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const work = items.filter((i) => !i.subtask && i.sprint_id === sprint.id);
  const planned = pointsOf(work);
  const notReady = work.filter((i) => i.refinement?.length);
  // The last retrospective's improvements still open, so planning makes room for them.
  const [lastRetro, setLastRetro] = useState<SprintHistory | null>(null);
  useEffect(() => {
    if (mode !== 'start') return;
    api.sprintHistory(projectKey).then((h) => setLastRetro(h.find((s) => s.retro) ?? null), () => {});
  }, [api, projectKey, mode]);
  const openActions = (lastRetro?.retro?.actions ?? []).filter((a) => a.status && a.status !== 'done');
  const weeks = starts && ends ? Math.round((Date.parse(ends) - Date.parse(starts)) / (7 * DAY)) : 0;

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      if (mode === 'start') {
        if (name.trim() !== sprint.name) await api.updateSprint(projectKey, sprint.id, { name: name.trim() });
        await api.startSprint(projectKey, sprint.id, { goal, startsOn: starts, endsOn: ends });
      } else {
        await api.updateSprint(projectKey, sprint.id, { name: name.trim(), goal, startsOn: starts || null, endsOn: ends || null });
      }
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal sprint-dialog" onSubmit={(e) => (e.preventDefault(), save())}>
        <h2>{mode === 'start' ? `Start ${sprint.name}` : `Edit ${sprint.name}`}</h2>
        {mode === 'start' && (
          <p className="meta">
            {work.length} work item{work.length === 1 ? '' : 's'}
            {planned > 0 && `, ${pts(planned)}`} will be the commitment.
            {velocity !== null && ` The team completed ${pts(velocity)} a sprint on average over its last sprints.`}
          </p>
        )}
        {mode === 'start' && productGoal && (
          <p className="pgoal-quote"><span>Product Goal</span>{productGoal}</p>
        )}
        {mode === 'start' && notReady.length > 0 && (
          <p className="sprint-warn">
            <Icon name="warn" /> {notReady.length} item{notReady.length === 1 ? " isn't" : "s aren't"} refined yet
            ({notReady.slice(0, 3).map((i) => i.ref).join(', ')}{notReady.length > 3 ? '…' : ''}): no size, description or acceptance criteria.
          </p>
        )}
        {mode === 'start' && openActions.length > 0 && (
          <div className="retro-carry">
            <b>Open improvements from the {lastRetro!.name} retrospective</b>
            <ul>
              {openActions.slice(0, 5).map((a) => (
                <li key={a.ref}><span className="ref">{a.ref}</span> {a.title}</li>
              ))}
            </ul>
          </div>
        )}
        {mode === 'start' && velocity !== null && planned > velocity * 1.15 && (
          <p className="sprint-warn">
            <Icon name="warn" /> {pts(planned)} planned is more than the team's velocity of {pts(velocity)}.
          </p>
        )}
        <label>
          Sprint name
          <input value={name} maxLength={120} required onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Sprint goal
          <textarea
            value={goal}
            maxLength={500}
            rows={3}
            autoFocus
            placeholder={productGoal ? 'The step toward the Product Goal this sprint delivers, in one sentence' : 'What the team will have done by the end, in one sentence'}
            onChange={(e) => setGoal(e.target.value)}
          />
        </label>
        {mode === 'start' && !goal.trim() && (
          <p className="meta">Scrum asks every sprint for a Sprint Goal: it keeps the team focused and gives the review something to judge.</p>
        )}
        <div className="sprint-dates">
          <label>
            Start date
            <input type="date" value={starts} required={mode === 'start'} onChange={(e) => setStarts(e.target.value)} />
          </label>
          <label>
            End date
            <input type="date" value={ends} min={starts || undefined} required={mode === 'start'} onChange={(e) => setEnds(e.target.value)} />
          </label>
          <div className="sprint-length" role="group" aria-label="Sprint length">
            {[1, 2, 3, 4].map((w) => (
              <button
                type="button"
                key={w}
                className={weeks === w ? 'on' : ''}
                disabled={!starts}
                onClick={() => setEnds(plusDays(starts, w * 7))}
              >
                {w} wk
              </button>
            ))}
          </div>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <span className="spacer" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !name.trim()}>
            {mode === 'start' ? 'Start sprint' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Completes a sprint: shows what was done, asks where open work goes, then shows the sprint report. */
export function CompleteSprintDialog({ api, projectKey, sprint, sprints, onClose, onDone }: {
  api: Api;
  projectKey: string;
  sprint: Sprint;
  sprints: Sprint[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [report, setReport] = useState<SprintReport | null>(null);
  const future = sprints.filter((s) => s.id !== sprint.id && !s.active && s.state !== 'closed');
  const [moveTo, setMoveTo] = useState(future[0]?.id ?? 'new');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ report: SprintReport; movedTo: string; next: string | null } | null>(null);
  // The Sprint Review: the verdict on the Sprint Goal (suggested from the work done) and what stakeholders said.
  const [outcome, setOutcome] = useState<GoalOutcome | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [retroSaved, setRetroSaved] = useState<number | null>(null);

  useEffect(() => {
    api.sprintReport(projectKey, sprint.id).then((r) => {
      setReport(r.report);
      setOutcome((o) => o ?? (sprint.goal ? suggestedOutcome(r.report) : null));
    }, (e) => setError((e as Error).message));
  }, [api, projectKey, sprint.id, sprint.goal]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (result ? onDone() : onClose());
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose, onDone, result]);

  const complete = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api.completeSprint(projectKey, sprint.id, moveTo, { ...(outcome ? { goalOutcome: outcome } : {}), reviewNotes });
      // The retrospective's improvements go to the sprint that comes next: where open work went, or the first planned one.
      const next = r.movedTo?.name ?? future[0]?.name ?? null;
      setResult({ report: r.report, movedTo: r.movedTo?.name ?? tr('the backlog'), next });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const list = (title: string, entries: SprintReport['completed'], kind: string) =>
    entries.length > 0 && (
      <div className={`report-list ${kind}`}>
        <h4>{title} <span>{entries.length}</span></h4>
        <ul>
          {entries.slice(0, 8).map((e) => (
            <li key={e.ref}>
              <span className="ref">{e.ref}</span> {e.title}
              {e.points !== null && <span className="pts-chip">{e.points}</span>}
            </li>
          ))}
          {entries.length > 8 && <li className="meta">and {entries.length - 8} more</li>}
        </ul>
      </div>
    );

  const shown = result?.report ?? report;
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && (result ? onDone() : onClose())}>
      <form className="modal sprint-dialog complete" onSubmit={(e) => (e.preventDefault(), result ? retroSaved !== null && onDone() : complete())}>
        <h2>{result ? `${sprint.name} is complete` : `Complete ${sprint.name}`}</h2>
        {!shown && !error && <p className="meta">Loading the sprint…</p>}
        {shown && (
          <>
            <div className="report-stats">
              <div><b>{pts(shown.committedPoints)}</b><span>committed</span></div>
              <div className="good"><b>{pts(shown.completedPoints)}</b><span>completed ({shown.completed.length} items)</span></div>
              <div className={shown.carried.length ? 'warn' : ''}><b>{pts(shown.carriedPoints)}</b><span>open ({shown.carried.length} items)</span></div>
              <div><b>{shown.added.length}</b><span>added after start</span></div>
            </div>
            {shown.unsized > 0 && (
              <p className="meta">{shown.unsized} item{shown.unsized === 1 ? ' has' : 's have'} no story points, so the totals leave {shown.unsized === 1 ? 'it' : 'them'} out.</p>
            )}
            {result ? (
              <p className="meta">
                {result.report.carried.length
                  ? `${result.report.carried.length} open item${result.report.carried.length === 1 ? '' : 's'} moved to ${result.movedTo}, with their subtasks.`
                  : 'Everything in the sprint was done.'}{' '}
                The report is kept with the sprint and counts toward the team's velocity.
              </p>
            ) : (
              shown.carried.length > 0 && (
                <label>
                  Move open work to
                  <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                    {future.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                    <option value="new">A new sprint</option>
                    <option value="backlog">Backlog</option>
                  </select>
                </label>
              )
            )}
            {!result && (
              <SprintReviewFields goal={sprint.goal ?? ''} outcome={outcome} notes={reviewNotes} onOutcome={setOutcome} onNotes={setReviewNotes} />
            )}
            {list(tr('Completed'), shown.completed, 'good')}
            {list(tr(result ? 'Moved on' : 'Not done'), shown.carried, 'warn')}
            {list(tr('Added after the start'), shown.added, 'added')}
          </>
        )}
        {result && retroSaved === null && (
          <fieldset className="review-box">
            <legend>Sprint Retrospective</legend>
            <RetroForm
              api={api}
              projectKey={projectKey}
              sprint={sprint}
              nextSprint={result.next}
              onSkip={onDone}
              onDone={(n) => setRetroSaved(n)}
            />
          </fieldset>
        )}
        {result && retroSaved !== null && (
          <p className="meta">
            Retrospective saved{retroSaved ? `, with ${retroSaved} improvement task${retroSaved === 1 ? '' : 's'} labelled retro-action` : ''}.
          </p>
        )}
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <span className="spacer" />
          {result ? (
            retroSaved !== null && <button className="primary">Done</button>
          ) : (
            <>
              <button type="button" onClick={onClose}>Cancel</button>
              <button className="primary" disabled={busy || !report}>Complete sprint</button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}

/** A button with a menu under it that closes on a click outside or Escape, as Jira's filter and "⋯" menus do. */
function Popover({ label, className, buttonClass, title, align, children }: {
  label: ReactNode;
  className?: string;
  buttonClass?: string;
  title?: string;
  align?: 'right';
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div className={`bl-pop ${className ?? ''}`} ref={box}>
      <button type="button" className={`${buttonClass ?? ''}${open ? ' open' : ''}`} title={title} aria-label={title} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {label}
      </button>
      {open && <div className={`bl-pop-menu${align === 'right' ? ' right' : ''}`}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

/** One of Jira's backlog filters (Version, Epic, Type, Label): pick any number, with a search when the list is long. */
function FilterMenu({ name, options, picked, onChange }: {
  name: string;
  options: { value: string; label: string; hint?: string }[];
  picked: string[];
  onChange: (next: string[]) => void;
}) {
  const [q, setQ] = useState('');
  const shown = q ? options.filter((o) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(q.toLowerCase())) : options;
  return (
    <Popover
      className="bl-filter"
      buttonClass={`bl-filter-btn${picked.length ? ' on' : ''}`}
      label={<>{name}{picked.length > 0 && <b>{picked.length}</b>}<Icon name="chevron" /></>}
    >
      {() => (
        <div className="bl-filter-list" role="group" aria-label={`Filter by ${name.toLowerCase()}`}>
          {options.length > 8 && (
            <input autoFocus placeholder={`Search ${name.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} />
          )}
          {shown.map((o) => (
            <label key={o.value} className="bl-check">
              <input
                type="checkbox"
                checked={picked.includes(o.value)}
                onChange={(e) => onChange(e.target.checked ? [...picked, o.value] : picked.filter((v) => v !== o.value))}
              />
              <span className="t">{o.label}</span>
              {o.hint && <span className="hint">{o.hint}</span>}
            </label>
          ))}
          {!shown.length && <p className="meta pad">No {name.toLowerCase()} matches.</p>}
          {picked.length > 0 && (
            <button type="button" className="link bl-filter-clear" onClick={() => onChange([])}>Clear {name.toLowerCase()}</button>
          )}
        </div>
      )}
    </Popover>
  );
}

const avatarHue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0);
const initialsOf = (name: string) => name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

/** Jira's row of assignee faces: click one to see only their work; the rest sit behind "+N". */
function AssigneeFilter({ people, picked, onChange }: {
  people: { id: string; name: string }[];
  picked: string[];
  onChange: (next: string[]) => void;
}) {
  const VISIBLE = 6;
  const toggle = (id: string) => onChange(picked.includes(id) ? picked.filter((v) => v !== id) : [...picked, id]);
  // Picked people stay in view even when they would sit behind "+N".
  const ordered = [...people.filter((p) => picked.includes(p.id)), ...people.filter((p) => !picked.includes(p.id))];
  const face = (p: { id: string; name: string }) => (
    <button
      key={p.id}
      type="button"
      className={`bl-face${picked.includes(p.id) ? ' on' : ''}`}
      style={{ background: `hsl(${avatarHue(p.name)} 50% 42%)` }}
      title={p.name}
      aria-label={`Only ${p.name}'s work`}
      aria-pressed={picked.includes(p.id)}
      onClick={() => toggle(p.id)}
    >
      {initialsOf(p.name)}
    </button>
  );
  const rest = ordered.slice(VISIBLE);
  return (
    <div className="bl-faces" role="group" aria-label="Filter by assignee">
      {ordered.slice(0, VISIBLE).map(face)}
      <Popover
        className="bl-faces-more"
        buttonClass={`bl-face more${picked.includes('none') || rest.some((p) => picked.includes(p.id)) ? ' on' : ''}`}
        title="More assignees"
        label={rest.length ? `+${rest.length}` : '⋯'}
      >
        {() => (
          <div className="bl-filter-list">
            {[...rest, { id: 'none', name: tr('Unassigned'), email: '', role: '' }].map((p) => (
              <label key={p.id} className="bl-check">
                <input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
                <span className="t">{p.name}</span>
              </label>
            ))}
          </div>
        )}
      </Popover>
    </div>
  );
}

type Dialog = { kind: 'start' | 'edit' | 'complete'; sprint: Sprint } | null;

/**
 * The product owner's page, as in Jira: the active and planned sprints over a ranked backlog.
 * Drag to rank, drag into a sprint to plan it, size with story points, then start the sprint.
 */
export function Backlog({ api, project, onOpen, onReload, onBoard, refresh }: {
  api: Api;
  project: Project;
  onOpen: (ref: string) => void;
  /** Reloads the project (its sprints and velocity) after a sprint changes. */
  onReload: () => void;
  onBoard: () => void;
  refresh: number;
}) {
  const key = project.key;
  const [items, setItems] = useState<WorkItem[]>([]);
  // Backlog totals from the server, which pages a big backlog.
  const [totals, setTotals] = useState({ total: 0, points: 0, unsized: 0, notReady: 0, doneHidden: 0 });
  // Changes after a sprint completes or a retrospective adds work, so the past sprints list reloads.
  const [historyTick, setHistoryTick] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE);
  const [moreBusy, setMoreBusy] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState('');
  const [find, setFind] = useState('');
  const [dragging, setDragging] = useState('');
  const [over, setOver] = useState<{ section: string; before: string | null } | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  // Which sections are closed, kept per project as Jira keeps it.
  const foldKey = `trace.backlog.folded.${key}`;
  const [folded, setFolded] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(foldKey) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  useEffect(() => localStorage.setItem(foldKey, JSON.stringify([...folded])), [foldKey, folded]);
  const [filters, setFilters] = useState<BacklogFilters>({});
  const [facets, setFacets] = useState<BacklogFacets | null>(null);
  const filtering = Object.values(filters).some((v) => v?.length);
  const setFilter = (f: keyof BacklogFilters) => (next: string[]) => setFilters((all) => ({ ...all, [f]: next }));
  const [newTitle, setNewTitle] = useState('');
  const canPlan = can(project, 'edit_items');
  const canManage = can(project, 'manage_releases');

  // The filter runs on the server, so it finds work beyond the page loaded.
  const [text, setText] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setText(find.trim()), 250);
    return () => clearTimeout(t);
  }, [find]);
  const load = useCallback(
    (limit = pageSize) =>
      api.backlog(key, { limit, text, ...filters }).then(
        (page) => {
          setItems([...Object.values(page.sprints).flat(), ...page.backlog]);
          setTotals({ total: page.total, points: page.points, unsized: page.unsized, notReady: page.notReady ?? 0, doneHidden: page.doneHidden });
          if (page.facets) setFacets(page.facets);
        },
        (e) => setError((e as Error).message),
      ),
    [api, key, text, pageSize, filters],
  );
  useEffect(() => {
    load();
  }, [load, refresh]);
  const showMore = async () => {
    setMoreBusy(true);
    const next = Math.min(pageSize + PAGE, 2000);
    setPageSize(next);
    await load(next);
    setMoreBusy(false);
  };
  useEffect(() => {
    api.members().then(setMembers, () => {});
  }, [api]);

  const sprints = (project.sprints ?? []).filter((s) => s.state !== 'closed');
  const active = sprints.filter((s) => s.active);
  const planned = sprints.filter((s) => !s.active);
  const open = new Set(sprints.map((s) => s.id));
  const velocity = project.velocity?.average ?? null;
  const needle = text.toLowerCase();
  // The server leaves out epics, subtasks and done work outside sprints.
  const sectionOf = (i: WorkItem) => (i.sprint_id && open.has(i.sprint_id) ? i.sprint_id : 'backlog');
  const inSection = (id: string) => items.filter((i) => sectionOf(i) === id);
  const hiddenDone = totals.doneHidden;

  const run = async (fn: () => Promise<unknown>, reloadProject = false) => {
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
    load();
    if (reloadProject) onReload();
  };

  /** Drops `ref` into a section, before `before` (or at the end). */
  const drop = (ref: string, section: string, before: string | null) => {
    // The row remounts in its new list, so its own dragend may never come.
    setDragging('');
    const list = inSection(section).filter((i) => i.ref !== ref);
    const at = before ? list.findIndex((i) => i.ref === before) : list.length;
    const above = at > 0 ? list[at - 1]?.ref : undefined;
    const below = at >= 0 && at < list.length ? list[at]?.ref : undefined;
    const item = items.find((i) => i.ref === ref);
    if (!item) return;
    const sprintId = section === 'backlog' ? null : section;
    const sameSection = sectionOf(item) === section;
    // Show the move at once; the reload puts it where the server says.
    setItems((all) => {
      const moved = { ...item, sprint_id: sprintId };
      const rest = all.filter((i) => i.ref !== ref);
      const idx = below ? rest.findIndex((i) => i.ref === below) : above ? rest.findIndex((i) => i.ref === above) + 1 : rest.length;
      return [...rest.slice(0, idx), moved, ...rest.slice(idx)];
    });
    run(() => api.rankItem(key, { ref, after: above, before: below, ...(sameSection ? {} : { sprintId }) }));
  };

  const createSprint = () =>
    run(() => api.createSprint(key, { name: nextSprintName(key, (project.sprints ?? []).map((s) => s.name)), future: true }), true);

  const row = (i: WorkItem, section: string) => {
    const epic = i.epic;
    return (
      <li
        key={i.ref}
        className={`bl-row${dragging === i.ref ? ' dragging' : ''}${over?.section === section && over.before === i.ref ? ' drop-before' : ''}${i.status === 'done' ? ' done' : ''}`}
        draggable={canPlan}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', i.ref);
          e.dataTransfer.effectAllowed = 'move';
          setDragging(i.ref);
        }}
        onDragEnd={() => (setDragging(''), setOver(null))}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (over?.section !== section || over.before !== i.ref) setOver({ section, before: i.ref });
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOver(null);
          const ref = e.dataTransfer.getData('text/plain');
          if (ref && ref !== i.ref) drop(ref, section, i.ref);
        }}
      >
        {canPlan && <span className="grip" aria-hidden>⋮⋮</span>}
        <span className={`type-badge ${i.type}`} title={tr(i.issue_type ?? i.type)}>
          <Icon name={['story', 'bug', 'task', 'epic'].includes(i.type) ? i.type : 'task'} />
        </span>
        <button className="bl-ref ref" onClick={() => onOpen(i.ref)}>{i.ref}</button>
        <button className="bl-title" onClick={() => onOpen(i.ref)} title={i.title}>{i.title}</button>
        {epic && <span className="card-epic bl-epic" title={`${epic.ref} ${epic.title}`}>{epic.title}</span>}
        {i.status !== 'done' && <RefinementChip item={i} />}
        {!!i.subtasks_total && <span className="sub-chip" title="Subtasks done">☑ {i.subtasks_done}/{i.subtasks_total}</span>}
        <span className={`bl-state stage-${i.status}`}>{tr(i.state ?? i.status.replace('_', ' '))}</span>
        <Priority level={i.priority} />
        {(() => {
          const who = members.find((m) => m.id === i.assignee_id) ?? (i.assignee ? { name: i.assignee } : undefined);
          return (
            <span className={`bl-who${who ? ' set' : ''}`} title={who?.name ?? 'Unassigned'} style={who ? { background: `hsl(${avatarHue(who.name)} 50% 42%)` } : undefined}>
              {who ? initialsOf(who.name) : <i className="nobody" />}
            </span>
          );
        })()}
        <select
          className={`pts-pick${i.story_points == null ? ' empty' : ''}`}
          value={i.story_points ?? ''}
          disabled={!canPlan}
          aria-label={`Story points for ${i.ref}`}
          title="Story points"
          onChange={(e) => {
            const v = e.target.value === '' ? null : Number(e.target.value);
            setItems((all) => all.map((x) => (x.ref === i.ref ? { ...x, story_points: v } : x)));
            run(() => api.setPoints(i.ref, v));
          }}
        >
          <option value="">–</option>
          {[...new Set([...POINT_SCALE, ...(i.story_points != null ? [i.story_points] : [])])].sort((a, b) => a - b).map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
        {canPlan && (
          <select
            className="move-pick"
            value=""
            aria-label={`Move ${i.ref}`}
            title="Move to"
            onChange={(e) => {
              const to = e.target.value;
              if (to === 'top') drop(i.ref, section, inSection(section)[0]?.ref ?? null);
              else if (to === 'bottom') drop(i.ref, section, null);
              else if (to) drop(i.ref, to, null);
            }}
          >
            <option value="">⋯</option>
            <option value="top">Move to top</option>
            <option value="bottom">Move to bottom</option>
            {sprints.filter((s) => s.id !== section).map((s) => (
              <option key={s.id} value={s.id}>Move to {s.name}</option>
            ))}
            {section !== 'backlog' && <option value="backlog">Move to backlog</option>}
          </select>
        )}
      </li>
    );
  };

  const section = (id: string, head: ReactNode, list: WorkItem[], empty: string) => (
    <section
      className={`bl-section${over?.section === id && over.before === null ? ' drop-end' : ''}${folded.has(id) ? ' folded' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (over?.section !== id || over.before !== null) setOver({ section: id, before: null });
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(null);
        const ref = e.dataTransfer.getData('text/plain');
        if (ref) drop(ref, id, null);
      }}
    >
      {head}
      {!folded.has(id) && (list.length ? <ol className="bl-list">{list.map((i) => row(i, id))}</ol> : <div className="bl-empty">{empty}</div>)}
    </section>
  );

  const fold = (id: string) => (
    <button
      className="ghost icon-only bl-fold"
      aria-label={folded.has(id) ? 'Show items' : 'Hide items'}
      aria-expanded={!folded.has(id)}
      onClick={() => setFolded((f) => {
        const next = new Set(f);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      })}
    >
      <Icon name="chevron" className={folded.has(id) ? 'turned' : ''} />
    </button>
  );

  const count = (n: number) => tr(`(${n} work item${n === 1 ? '' : 's'})`);
  const unsizedNote = (n: number) =>
    n > 0 && <span className="bl-unsized" title="Work items with no story points; the totals leave them out">{n} unsized</span>;

  /** To do, in progress and done, in story points, as Jira's sprint rows show them. */
  const statusBar = (list: WorkItem[]) => {
    const finished = (i: WorkItem) => i.sprint_done ?? i.status === 'done';
    const by = (s: string) =>
      list.filter((i) =>
        s === 'done' ? finished(i) : !finished(i) && (s === 'todo' ? ['backlog', 'todo'].includes(i.status) : ['in_progress', 'in_review'].includes(i.status)),
      );
    const sized = list.some((i) => i.story_points != null);
    const v = (s: string) => (sized ? Math.round(pointsOf(by(s)) * 10) / 10 : by(s).length);
    const unit = tr(sized ? 'story points' : 'work items');
    return (
      <span className="bl-mix">
        <i className="todo" title={`To Do: ${v('todo')} ${unit}`}>{v('todo')}</i>
        <i className="doing" title={`In progress: ${v('doing')} ${unit}`}>{v('doing')}</i>
        <i className="done" title={`Done: ${v('done')} ${unit}`}>{v('done')}</i>
      </span>
    );
  };

  /** The "⋯" menu at the end of a sprint's row. */
  const sprintMenu = (s: Sprint, isActive: boolean) => (
    <Popover buttonClass="ghost icon-only bl-more-btn" title={`${s.name} actions`} align="right" label="⋯">
      {(close) => (
        <div className="bl-menu">
          {canManage && <button type="button" onClick={() => (close(), setDialog({ kind: 'edit', sprint: s }))}>Edit sprint</button>}
          {isActive && <button type="button" onClick={() => (close(), onBoard())}>Open board</button>}
          <button type="button" onClick={() => (close(), setFolded(new Set([...sprints.map((x) => x.id), 'backlog'].filter((id) => id !== s.id))))}>
            Show only this sprint
          </button>
        </div>
      )}
    </Popover>
  );

  const people = (facets?.assignees ?? [])
    .map((id) => members.find((m) => m.id === id) ?? facets?.former?.find((m) => m.id === id))
    .filter((m): m is { id: string; name: string } => !!m)
    .sort((a, b) => a.name.localeCompare(b.name));

  const backlogItems = inSection('backlog');
  return (
    <div className="backlog-page">
      <ProductGoalBar api={api} project={project} onChanged={onReload} />
      <div className="board-tools bl-tools">
        <label className="find">
          <Icon name="search" />
          <input placeholder="Search backlog" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Search backlog by title or key" />
        </label>
        {people.length > 0 && <AssigneeFilter people={people} picked={filters.assignee ?? []} onChange={setFilter('assignee')} />}
        {facets && facets.releases.length > 0 && (
          <FilterMenu
            name={tr('Version')}
            picked={filters.release ?? []}
            onChange={setFilter('release')}
            options={[...facets.releases.map((r) => ({ value: r.id, label: r.name, hint: r.released ? tr('Released') : undefined })), { value: 'none', label: tr('No version') }]}
          />
        )}
        {facets && facets.epics.length > 0 && (
          <FilterMenu
            name={tr('Epic')}
            picked={filters.epic ?? []}
            onChange={setFilter('epic')}
            options={[...facets.epics.map((e) => ({ value: e.ref, label: e.title, hint: tr(e.done ? `${e.ref} · Done` : e.ref) })), { value: 'none', label: tr('No epic') }]}
          />
        )}
        {facets && facets.types.length > 1 && (
          <FilterMenu name={tr('Type')} picked={filters.type ?? []} onChange={setFilter('type')} options={facets.types.map((t) => ({ value: t, label: t }))} />
        )}
        {facets && facets.labels.length > 0 && (
          <FilterMenu
            name={tr('Label')}
            picked={filters.label ?? []}
            onChange={setFilter('label')}
            options={[...facets.labels.map((l) => ({ value: l, label: l })), { value: 'none', label: tr('No label') }]}
          />
        )}
        <button
          type="button"
          className={`bl-filter-btn${filters.ready?.includes('no') ? ' on' : ''}`}
          aria-pressed={!!filters.ready?.includes('no')}
          title="Backlog refinement: items with no story points, no description, or stories with no acceptance criteria"
          onClick={() => setFilter('ready')(filters.ready?.includes('no') ? [] : ['no'])}
        >
          Needs refinement
        </button>
        {(filtering || find) && (
          <button type="button" className="link bl-clear" onClick={() => (setFilters({}), setFind(''))}>Clear filters</button>
        )}
        <span className="spacer" />
        {velocity !== null && (
          <span className="velocity-chip" title={(project.velocity?.sprints ?? []).map((s) => tr(`${s.name}: ${s.completed} of ${s.committed}`)).join('\n')}>
            Velocity <b>{pts(velocity)}</b> a sprint
          </span>
        )}
      </div>
      {error && <p className="error">{error}</p>}

      {active.map((s) => {
        const list = inSection(s.id);
        return (
          <div key={s.id}>
            {section(
              s.id,
              <header className="bl-head active">
                {fold(s.id)}
                <h3>{s.name}</h3>
                <span className="bl-tag live">Active</span>
                <span className="bl-when">{sprintWhen(s)}</span>
                <span className="bl-count">{count(list.length)}</span>
                {unsizedNote(list.filter((i) => i.story_points == null).length)}
                <span className="spacer" />
                {statusBar(list)}
                {canManage && <button onClick={() => setDialog({ kind: 'complete', sprint: s })}>Complete sprint</button>}
                {sprintMenu(s, true)}
                {s.goal && !folded.has(s.id) && <p className="bl-goal"><span>Goal</span>{s.goal}</p>}
              </header>,
              list,
              tr(filtering || needle ? 'Nothing in this sprint matches.' : 'Nothing in this sprint yet.'),
            )}
          </div>
        );
      })}

      {planned.map((s) => {
        const list = inSection(s.id);
        const total = pointsOf(list);
        const over = velocity !== null && total > velocity * 1.15;
        return (
          <div key={s.id}>
            {section(
              s.id,
              <header className="bl-head">
                {fold(s.id)}
                <h3>{s.name}</h3>
                <span className="bl-when">{sprintWhen(s)}</span>
                <span className="bl-count">{count(list.length)}</span>
                {unsizedNote(list.filter((i) => i.story_points == null).length)}
                {velocity !== null && list.length > 0 && (
                  <span className={`cap${over ? ' over' : ''}`} title={`The team's velocity is ${pts(velocity)} a sprint`}>
                    {Math.round((total / velocity) * 100)}% of velocity
                  </span>
                )}
                <span className="spacer" />
                {statusBar(list)}
                {canManage && (
                  <button
                    disabled={active.length > 0 || list.length === 0}
                    title={active.length ? `Complete ${active[0].name} first` : list.length ? '' : 'Plan some work into it first'}
                    onClick={() => setDialog({ kind: 'start', sprint: s })}
                  >
                    Start sprint
                  </button>
                )}
                {sprintMenu(s, false)}
                {s.goal && !folded.has(s.id) && <p className="bl-goal"><span>Goal</span>{s.goal}</p>}
              </header>,
              list,
              tr(filtering || needle ? 'Nothing in this sprint matches.' : 'Plan this sprint by dragging work here from the backlog.'),
            )}
          </div>
        );
      })}

      {section(
        'backlog',
        <header className="bl-head">
          {fold('backlog')}
          <h3>Backlog</h3>
          <span className="bl-count">{count(totals.total)}</span>
          {unsizedNote(totals.unsized)}
          {totals.notReady > 0 && (
            <span className="bl-unsized" title="Open backlog items with no story points, no description, or stories with no acceptance criteria">
              {totals.notReady} need refinement
            </span>
          )}
          {hiddenDone > 0 && <span className="meta">{hiddenDone} done not shown</span>}
          <span className="spacer" />
          {statusBar(backlogItems)}
          {canManage && <button onClick={createSprint}>Create sprint</button>}
        </header>,
        backlogItems,
        tr(needle || filtering ? 'Nothing in the backlog matches.' : 'The backlog is empty.'),
      )}
      {backlogItems.length < totals.total && (
        <div className="bl-more">
          <span className="meta">Showing the newest {backlogItems.length} of {totals.total}</span>
          <button className="ghost" disabled={moreBusy} onClick={showMore}>
            {moreBusy ? 'Loading…' : `Show ${Math.min(PAGE, totals.total - backlogItems.length)} more`}
          </button>
        </div>
      )}
      {can(project, 'create_items') && (
        <form
          className="bl-create"
          onSubmit={(e) => {
            e.preventDefault();
            const title = newTitle.trim();
            if (!title) return;
            setNewTitle('');
            run(() => api.createItem(key, { type: 'story', title }));
          }}
        >
          <Icon name="plus" />
          <input value={newTitle} maxLength={300} placeholder="Create a story at the top of the backlog" aria-label="New story title" onChange={(e) => setNewTitle(e.target.value)} />
        </form>
      )}

      <SprintHistoryList
        api={api}
        project={project}
        refresh={refresh + historyTick}
        nextSprint={(active[0] ?? planned[0])?.name ?? null}
        onOpen={onOpen}
        onChanged={load}
      />

      {dialog && dialog.kind !== 'complete' && (
        <SprintDialog
          api={api}
          projectKey={key}
          sprint={dialog.sprint}
          mode={dialog.kind}
          items={items}
          velocity={velocity}
          productGoal={project.productGoal?.statement ?? null}
          onClose={() => setDialog(null)}
          onDone={() => (setDialog(null), onReload(), load())}
        />
      )}
      {dialog?.kind === 'complete' && (
        <CompleteSprintDialog
          api={api}
          projectKey={key}
          sprint={dialog.sprint}
          sprints={project.sprints ?? []}
          onClose={() => setDialog(null)}
          onDone={() => (setDialog(null), onReload(), load(), setHistoryTick((n) => n + 1))}
        />
      )}
    </div>
  );
}

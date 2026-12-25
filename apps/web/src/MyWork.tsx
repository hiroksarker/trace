import { locale, tr } from './i18n';
import { useEffect, useMemo, useState } from 'react';
import { STATUSES, type Api, type MyRole, type MyWorkItem } from './api';
import { Icon } from './icons';

/** Where an item sits by its due date, on the caller's own calendar. */
export type DueBucket = 'overdue' | 'today' | 'soon' | 'later' | 'none' | 'done';

/** "Due soon" is due within this many days after today, as the API counts it. */
export const SOON_DAYS = 7;

const BUCKETS: { id: DueBucket; label: string; hint: string }[] = [
  { id: 'overdue', label: tr('Overdue'), hint: tr('Past its due date and not done') },
  { id: 'today', label: tr('Due today'), hint: tr('Due today') },
  { id: 'soon', label: tr('Due soon'), hint: tr(`Due in the next ${SOON_DAYS} days`) },
  { id: 'later', label: tr('Later'), hint: tr(`Due more than ${SOON_DAYS} days from now`) },
  { id: 'none', label: tr('No due date'), hint: tr('Open, with no due date set') },
  { id: 'done', label: tr('Done lately'), hint: tr('Done in the last 30 days') },
];

const ROLES: { id: MyRole | 'all'; label: string }[] = [
  { id: 'all', label: tr('All') },
  { id: 'assignee', label: tr('Assigned to me') },
  { id: 'qa', label: tr('QA assigned to me') },
  { id: 'reporter', label: tr('Reported by me') },
];

const ROLE_CHIP: Record<MyRole, string> = { assignee: tr('Assignee'), qa: 'QA', reporter: tr('Reporter') };

/** Today as "YYYY-MM-DD" in the person's own time zone. */
export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whole days from `from` to `to`, both "YYYY-MM-DD". */
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

const shortDay = (day: string, today: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString(locale, {
    month: 'short', day: 'numeric', year: day.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  });

export function bucketOf(item: Pick<MyWorkItem, 'status' | 'due_date'>, today: string): DueBucket {
  if (item.status === 'done') return 'done';
  if (!item.due_date) return 'none';
  const d = daysBetween(today, item.due_date);
  if (d < 0) return 'overdue';
  if (d === 0) return 'today';
  return d <= SOON_DAYS ? 'soon' : 'later';
}

/** The due chip's words: "3 days overdue", "Due today", "Due in 2 days", "Due Jan 14". */
export function dueText(item: Pick<MyWorkItem, 'status' | 'due_date'>, today: string): string {
  if (!item.due_date) return tr('No due date');
  const d = daysBetween(today, item.due_date);
  if (item.status === 'done') return tr(`Was due ${shortDay(item.due_date, today)}`);
  if (d < -1) return tr(`${-d} days overdue`);
  if (d === -1) return tr('1 day overdue');
  if (d === 0) return tr('Due today');
  if (d === 1) return tr('Due tomorrow');
  if (d <= SOON_DAYS) return tr(`Due in ${d} days`);
  return tr(`Due ${shortDay(item.due_date, today)}`);
}

const stageLabel = (s: string) => STATUSES.find((x) => x.id === s)?.label ?? s;

/**
 * My work: every item the signed-in person is the assignee, QA assignee or reporter of, across
 * projects, grouped by when it is due, so overdue and soon-due work is in front of them without a search.
 */
export function MyWork({ api, onOpen, refresh }: { api: Api; onOpen: (ref: string) => void; refresh: number }) {
  const [items, setItems] = useState<MyWorkItem[] | null>(null);
  const [done, setDone] = useState(() => localStorage.getItem('trace.mywork.done') === 'true');
  const [role, setRole] = useState<MyRole | 'all'>(() => (localStorage.getItem('trace.mywork.role') as MyRole) || 'all');
  const [bucket, setBucket] = useState<DueBucket | ''>('');
  const [project, setProject] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    api.myWork(done).then((l) => live && (setItems(l), setError('')), (e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [api, done, refresh]);

  const today = localDay();
  const projects = useMemo(
    () => [...new Map((items ?? []).map((i) => [i.project_key, i.project_name])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    [items],
  );
  const needle = text.trim().toLowerCase();
  // Each filter counts what the others leave, so the numbers on the buttons add up to what shows.
  const base = (items ?? []).filter(
    (i) => (!project || i.project_key === project) && (!needle || i.title.toLowerCase().includes(needle) || i.ref.toLowerCase().includes(needle)),
  );
  const byRole = base.filter((i) => role === 'all' || i.roles.includes(role));
  const shown = byRole.filter((i) => !bucket || bucketOf(i, today) === bucket);
  const bucketCount = (b: DueBucket) => byRole.filter((i) => bucketOf(i, today) === b).length;
  const roleCount = (r: MyRole | 'all') => base.filter((i) => r === 'all' || i.roles.includes(r)).length;

  const groups = BUCKETS.map((b) => [b, shown.filter((i) => bucketOf(i, today) === b.id)] as const).filter(([, l]) => l.length);
  const tiles = BUCKETS.filter((b) => b.id !== 'done' || done);

  const pickRole = (r: MyRole | 'all') => {
    localStorage.setItem('trace.mywork.role', r);
    setRole(r);
  };
  const toggleDone = (on: boolean) => {
    localStorage.setItem('trace.mywork.done', String(on));
    if (!on && bucket === 'done') setBucket('');
    setDone(on);
  };

  const star = async (item: MyWorkItem) => {
    const on = !item.starred;
    setItems((l) => l && l.map((i) => (i.ref === item.ref ? { ...i, starred: on } : i)));
    try {
      await api.star(item.ref, on);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="for-you my-work">
      <header className="fy-head">
        <div>
          <h1>My work</h1>
          <p className="meta">Everything you're the assignee, QA assignee or reporter of, across every project. Soonest due first.</p>
        </div>
        <span className="spacer" />
        <label className="mw-done">
          <input type="checkbox" checked={done} onChange={(e) => toggleDone(e.target.checked)} />
          Show done (last 30 days)
        </label>
      </header>
      {error && <p className="error">{error}</p>}

      <div className="mw-tiles" role="group" aria-label="Filter by due date">
        {tiles.map((b) => {
          const n = items ? bucketCount(b.id) : null;
          return (
            <button
              key={b.id}
              className={`mw-tile due-${b.id}${bucket === b.id ? ' on' : ''}${n ? '' : ' zero'}`}
              aria-pressed={bucket === b.id}
              title={`${b.hint}. Click to show only these.`}
              onClick={() => setBucket((x) => (x === b.id ? '' : b.id))}
            >
              <span className="mw-tile-n">{n ?? '–'}</span>
              <span className="mw-tile-label">
                <span className="mw-dot" />
                {b.label}
              </span>
            </button>
          );
        })}
      </div>

      <div className="mw-bar">
        <nav className="fy-tabs" role="tablist" aria-label="Your role">
          {ROLES.map((r) => (
            <button key={r.id} role="tab" aria-selected={role === r.id} className={role === r.id ? 'on' : ''} onClick={() => pickRole(r.id)}>
              {r.label}
              {items && <span className="fy-count">{roleCount(r.id)}</span>}
            </button>
          ))}
        </nav>
        <span className="spacer" />
        {projects.length > 1 && (
          <select value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project">
            <option value="">All projects</option>
            {projects.map(([k, n]) => (
              <option key={k} value={k}>
                {n} ({k})
              </option>
            ))}
          </select>
        )}
        <label className="mw-find">
          <Icon name="search" />
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Find in my work" aria-label="Find in my work" />
        </label>
      </div>

      {items === null && !error && <div className="fy-list"><p className="meta fy-empty">Loading…</p></div>}
      {items && !shown.length && (
        <div className="fy-list fy-blank">
          <span className="empty-icon"><Icon name={bucket === 'overdue' ? 'check' : 'user'} /></span>
          <p className="meta">
            {!items.length
              ? "Nothing open has you as its assignee, QA assignee or reporter. Items you create, or that someone gives you, show here."
              : bucket === 'overdue'
                ? 'Nothing overdue. Nice.'
                : 'Nothing matches these filters.'}
          </p>
          {(bucket || project || needle || role !== 'all') && !!items.length && (
            <button className="link" onClick={() => (setBucket(''), setProject(''), setText(''), pickRole('all'))}>
              Clear filters
            </button>
          )}
        </div>
      )}

      {groups.map(([b, list]) => (
        <section key={b.id} className={`fy-group mw-group due-${b.id}`}>
          <h3>
            <span className="mw-dot" />
            {b.label} <span className="mw-group-n">{list.length}</span>
          </h3>
          <ul className="fy-list">
            {list.map((i) => {
              const due = bucketOf(i, today);
              return (
                <li key={i.ref} className={`fy-row mw-row due-${due}`}>
                  <button className="fy-open" onClick={() => onOpen(i.ref)}>
                    <span className={`type-badge ${i.type}`} title={i.issue_type ?? i.type}>
                      <Icon name={['story', 'bug', 'task', 'epic'].includes(i.type) ? i.type : 'task'} />
                    </span>
                    <span className="fy-text">
                      <span className="fy-title">{i.title}</span>
                      <span className="fy-meta">
                        {i.ref} <i>•</i> {i.project_name}
                        {i.sprint && (
                          <>
                            {' '}<i>•</i> {i.sprint}
                          </>
                        )}
                        {i.priority !== 'none' && (
                          <>
                            {' '}<i>•</i> <span className={`mw-prio p-${i.priority}`}>{tr(i.priority)}</span>
                          </>
                        )}
                      </span>
                    </span>
                  </button>
                  <span className="mw-roles" aria-label="Your roles">
                    {i.roles.map((r) => (
                      <span key={r} className={`mw-role r-${r}`} title={roleTitle(r, i)}>
                        {ROLE_CHIP[r]}
                      </span>
                    ))}
                  </span>
                  <span className={`fy-status stage-${i.status}`}>{tr(i.state ?? stageLabel(i.status))}</span>
                  <span
                    className={`mw-due due-${due}`}
                    title={i.due_date ? `Due ${new Date(`${i.due_date}T00:00:00`).toLocaleDateString(locale, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}` : 'No due date'}
                  >
                    {due !== 'none' && due !== 'done' && <Icon name={due === 'overdue' ? 'warn' : 'clock'} />}
                    {due === 'none' && i.sprint_ends ? `Sprint ends ${shortDay(i.sprint_ends, today)}` : dueText(i, today)}
                  </span>
                  <button
                    className={`ghost icon-only star-button${i.starred ? ' on' : ''}`}
                    aria-pressed={i.starred}
                    aria-label={i.starred ? `Unstar ${i.ref}` : `Star ${i.ref}`}
                    title={i.starred ? 'Unstar' : 'Star'}
                    onClick={() => star(i)}
                  >
                    <Icon name="star" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {items && items.length >= 500 && <p className="meta fy-foot">Showing your first 500 items. Use the filters or search to narrow it down.</p>}
    </div>
  );
}

/** Hover text for a role chip: who else is on the item. */
function roleTitle(r: MyRole, i: MyWorkItem): string {
  const others = [
    r !== 'assignee' && tr(i.assignee ? `Assignee: ${i.assignee}` : 'Unassigned'),
    r !== 'qa' && i.qa_assignee && tr(`QA: ${i.qa_assignee}`),
    r !== 'reporter' && i.reporter && tr(`Reporter: ${i.reporter}`),
  ].filter(Boolean);
  const mine = tr(r === 'assignee' ? "You're the assignee" : r === 'qa' ? "You're the QA assignee" : 'You reported it');
  return [mine, ...others].join('. ');
}

import { locale, tr } from './i18n';
import { useEffect, useRef, useState } from 'react';
import type { Api, Dashboard as Data, RunPoint, Status } from './api';
import { daysLeft, shortDay } from './Backlog';
import { Icon } from './icons';

// Status colors (fixed, never reused as series colors). Each always ships with a text label.
const RESULT_PARTS = [
  { key: 'passed', label: tr('Passed'), color: 'var(--status-good)' },
  { key: 'failed', label: tr('Failed'), color: 'var(--status-critical)' },
  { key: 'other', label: tr('Blocked or skipped'), color: 'var(--status-warning)' },
  { key: 'untested', label: tr('Not run'), color: 'var(--neutral)' },
] as const;

const COVERAGE_PARTS = [
  { key: 'full', label: tr('Fully tested'), color: 'var(--status-good)' },
  { key: 'partial', label: tr('Partly tested'), color: 'var(--status-warning)' },
  { key: 'none', label: tr('No tests'), color: 'var(--status-critical)' },
  { key: 'no_criteria', label: tr('No criteria yet'), color: 'var(--neutral)' },
] as const;

/** Stacked columns of test results per run, oldest first, with a hover tooltip and a table view. */
export function RunTrend({ runs }: { runs: RunPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(600);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.floor(e.contentRect.width))));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [table]);
  if (!runs.length) return <p className="meta">No test runs yet.</p>;

  const H = 180, pad = { l: 32, r: 8, t: 8, b: 22 };
  const max = Math.max(...runs.map((r) => r.passed + r.failed + r.other + r.untested), 1);
  const band = (W - pad.l - pad.r) / runs.length;
  const bw = Math.min(24, band * 0.6);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const ticks = [0, Math.round(max / 2), max].filter((v, i, a) => a.indexOf(v) === i);

  return (
    <div>
      <div className="legend">
        {RESULT_PARTS.map((p) => (
          <span key={p.key}>
            <i style={{ background: p.color }} />
            {p.label}
          </span>
        ))}
        <button className="link" onClick={() => setTable((t) => !t)}>
          {table ? 'Show chart' : 'Show table'}
        </button>
      </div>
      {table ? (
        <table className="results compact">
          <thead>
            <tr>
              <th>Run</th>
              <th>Name</th>
              {RESULT_PARTS.map((p) => (
                <th key={p.key}>{p.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.ref}>
                <td className="mono">{r.ref}</td>
                <td>{r.name}</td>
                {RESULT_PARTS.map((p) => (
                  <td key={p.key}>{r[p.key]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="chart" ref={box}>
          <svg width={W} height={H} role="img" aria-label="Test results per run">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="grid" />
                <text x={pad.l - 6} y={y(t) + 4} className="tick" textAnchor="end">
                  {t}
                </text>
              </g>
            ))}
            {runs.map((r, i) => {
              const x = pad.l + band * i + (band - bw) / 2;
              let base = 0;
              const parts = RESULT_PARTS.filter((p) => r[p.key] > 0);
              return (
                <g key={r.ref} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                  {/* Hit target wider and taller than the bar. */}
                  <rect x={pad.l + band * i} y={pad.t} width={band} height={H - pad.t - pad.b} fill="transparent" />
                  {parts.map((p, j) => {
                    const v = r[p.key];
                    const top = y(base + v);
                    const h = y(base) - top - (j > 0 ? 2 : 0); // 2px surface gap between segments
                    base += v;
                    const last = j === parts.length - 1;
                    return last ? (
                      <path
                        key={p.key}
                        d={`M${x},${top + h} V${top + 4} q0,-4 4,-4 H${x + bw - 4} q4,0 4,4 V${top + h} Z`}
                        fill={p.color}
                      />
                    ) : (
                      <rect key={p.key} x={x} y={top} width={bw} height={Math.max(h, 0)} fill={p.color} />
                    );
                  })}
                  <text x={x + bw / 2} y={H - 6} className="tick" textAnchor="middle">
                    {r.ref.split('-').pop()}
                  </text>
                </g>
              );
            })}
          </svg>
          {hover !== null && (
            <div className="tooltip" style={{ left: Math.min(pad.l + band * (hover + 0.5) + bw, W - 170) }}>
              <strong>
                {runs[hover].ref} · {runs[hover].source === 'ci' ? 'CI' : 'manual'}
              </strong>
              <div>{runs[hover].name}</div>
              {RESULT_PARTS.map((p) => (
                <div key={p.key}>
                  <i style={{ background: p.color }} /> {p.label}: {runs[hover][p.key]}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** One horizontal bar split into labelled parts. */
function Segmented({ parts, counts }: { parts: readonly { key: string; label: string; color: string }[]; counts: Record<string, number> }) {
  const total = parts.reduce((n, p) => n + (counts[p.key] ?? 0), 0);
  if (!total) return <p className="meta">Nothing to show yet.</p>;
  return (
    <>
      <div className="segbar" role="img" aria-label={parts.map((p) => `${p.label} ${counts[p.key] ?? 0}`).join(', ')}>
        {parts
          .filter((p) => counts[p.key])
          .map((p) => (
            <div key={p.key} style={{ flex: counts[p.key], background: p.color }} title={`${p.label}: ${counts[p.key]}`} />
          ))}
      </div>
      <div className="legend">
        {parts.map((p) => (
          <span key={p.key}>
            <i style={{ background: p.color }} />
            {p.label} <b>{counts[p.key] ?? 0}</b>
          </span>
        ))}
      </div>
    </>
  );
}

// Status categories, as Jira colors them: to do gray, in progress blue, done green.
const STAGE_COLOR: Record<Status, string> = {
  backlog: '#b3b9c4',
  todo: '#8590a2',
  in_progress: '#1d7afc',
  in_review: '#6e5dc6',
  done: '#22a06b',
};
const STAGE_LOZENGE: Record<Status, string> = {
  backlog: 'todo', todo: 'todo', in_progress: 'progress', in_review: 'progress', done: 'done',
};

// Highest first, as Jira lists them left to right.
const PRIORITIES = [
  { id: 'urgent', label: tr('Urgent'), color: '#c9372c', path: 'M4 9.5 8 5.5l4 4M4 6 8 2l4 4' },
  { id: 'high', label: tr('High'), color: '#e2483d', path: 'M4 10 8 6l4 4' },
  { id: 'medium', label: tr('Medium'), color: '#e06c00', path: 'M3.5 6.5h9M3.5 9.5h9' },
  { id: 'low', label: tr('Low'), color: '#1d7afc', path: 'M4 6l4 4 4-4' },
  { id: 'none', label: tr('None'), color: '#8590a2', path: 'M4 8h8' },
] as const;

const avatarColor = (s: string) => `hsl(${[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)} 45% 42%)`;
const initials = (name: string) =>
  name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

function Avatar({ name, unassigned, size = 24 }: { name: string; unassigned?: boolean; size?: number }) {
  return unassigned ? (
    <span className="sum-avatar none" style={{ width: size, height: size }} aria-hidden="true">
      <svg width={size * 0.6} height={size * 0.6} viewBox="0 0 16 16"><path d="M8 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM3 14c.5-2.8 2.5-4.2 5-4.2s4.5 1.4 5 4.2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
    </span>
  ) : (
    <span className="sum-avatar" style={{ width: size, height: size, background: avatarColor(name), fontSize: size * 0.4 }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

function PriorityIcon({ id }: { id: string }) {
  const p = PRIORITIES.find((x) => x.id === id) ?? PRIORITIES[4];
  return (
    <svg className="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d={p.path} fill="none" stroke={p.color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function TypeIcon({ base, subtask }: { base: string; subtask: boolean }) {
  const name = subtask ? 'subtask' : base;
  if (name === 'subtask') {
    return (
      <svg className="icon type-ic subtask" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2.5 2.5h6v6h-6zM7.5 7.5h6v6h-6z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    );
  }
  return <Icon name={name} className={`type-ic ${name}`} />;
}

/** "about 6 hours ago" */
function ago(at: string) {
  const s = (Date.now() - Date.parse(at)) / 1000;
  if (s < 60) return tr('just now');
  const m = Math.round(s / 60);
  if (m < 60) return tr(`${m} minute${m === 1 ? '' : 's'} ago`);
  const h = Math.round(m / 60);
  if (h < 24) return tr(`about ${h} hour${h === 1 ? '' : 's'} ago`);
  const d = Math.round(h / 24);
  return tr(`${d} day${d === 1 ? '' : 's'} ago`);
}

function dayHeading(at: string) {
  const d = new Date(at);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(d)) / 86400e3);
  if (diff === 0) return tr('Today');
  if (diff === 1) return tr('Yesterday');
  return d.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' });
}

const FIELD_NAMES: Record<string, string> = {
  state: 'status', status: 'status', assignee_id: 'assignee', sprint_id: 'sprint', release_id: 'release',
  story_points: tr('story points'), due_date: tr('due date'), start_date: tr('start date'), issue_type: tr('issue type'),
  claimed_by: 'claim', parent_id: 'parent',
};

/** What the person did, in Jira's words: `updated field "status" on`. */
function describe(a: Data['activity'][number]) {
  switch (a.action) {
    case 'created': return tr('created');
    case 'claimed': return tr('claimed');
    case 'released': return tr('released the claim on');
    case 'linked': return tr('linked');
    case 'unlinked': return tr('removed a link from');
    case 'criterion_added': return tr('added acceptance criteria to');
    case 'coverage_linked': return tr('linked a test case to');
    case 'updated': {
      const keys = Object.keys(a.changes ?? {}).filter((k) => !(k === 'status' && 'state' in a.changes) && k !== 'type');
      if (!keys.length) return tr('updated');
      const k = keys[0];
      return tr(`updated field "${FIELD_NAMES[k] ?? k.replace(/_/g, ' ')}"${keys.length > 1 ? ` and ${keys.length - 1} more` : ''} on`);
    }
    default: return a.action.replace(/_/g, ' ');
  }
}

/** Status overview: a donut of the sprint's items by the project's own statuses. */
function StatusDonut({ states, onPick }: { states: Data['states']; onPick: (name: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const total = states.reduce((n, s) => n + s.n, 0);
  if (!total) return <p className="meta">No work items in this sprint yet.</p>;
  const R = 92, r = 64, C = 110;
  const gap = states.length > 1 ? 0.012 : 0; // a thin surface gap between segments, in turns
  let at = 0;
  const arcs = states.map((s) => {
    const from = at, to = at + s.n / total;
    at = to;
    return { s, from: from + gap / 2, to: Math.max(from + gap / 2 + 0.0001, to - gap / 2) };
  });
  const pt = (t: number, rad: number) => [C + rad * Math.sin(2 * Math.PI * t), C - rad * Math.cos(2 * Math.PI * t)];
  const path = (from: number, to: number) => {
    if (to - from >= 0.9999) {
      return `M${C},${C - R} A${R},${R} 0 1 1 ${C - 0.01},${C - R} L${C - 0.01},${C - r} A${r},${r} 0 1 0 ${C},${C - r} Z`;
    }
    const big = to - from > 0.5 ? 1 : 0;
    const [x1, y1] = pt(from, R), [x2, y2] = pt(to, R), [x3, y3] = pt(to, r), [x4, y4] = pt(from, r);
    return `M${x1},${y1} A${R},${R} 0 ${big} 1 ${x2},${y2} L${x3},${y3} A${r},${r} 0 ${big} 0 ${x4},${y4} Z`;
  };
  const shown = hover === null ? null : states[hover];
  return (
    <div className="sum-donut">
      <svg width={C * 2} height={C * 2} viewBox={`0 0 ${C * 2} ${C * 2}`} role="img"
        aria-label={states.map((s) => `${s.name} ${s.n}`).join(', ')}>
        {arcs.map((a, i) => (
          <path key={a.s.name} d={path(a.from, a.to)} fill={STAGE_COLOR[a.s.stage]}
            opacity={hover === null || hover === i ? 1 : 0.35}
            onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => onPick(a.s.name)} />
        ))}
        <text x={C} y={C + 2} textAnchor="middle" className="sum-donut-n">{shown ? shown.n : total}</text>
        <text x={C} y={C + 24} textAnchor="middle" className="sum-donut-label">
          {shown ? shown.name : 'Total work items'}
        </text>
      </svg>
      <ul className="sum-donut-legend">
        {states.map((s, i) => (
          <li key={s.name}>
            <button className="link-plain" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => onPick(s.name)}>
              <i style={{ background: STAGE_COLOR[s.stage] }} />
              {tr(s.name)}: <b>{s.n}</b>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Priority breakdown: one column per priority, highest on the left. */
function PriorityBars({ counts, onPick }: { counts: Record<string, number>; onPick: (id: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(520);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.floor(e.contentRect.width))));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const values = PRIORITIES.map((p) => counts[p.id] ?? 0);
  const raw = Math.max(...values, 1);
  // A round top for the axis: 1, 2, 5 steps.
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => raw / s <= 4) ?? 1000;
  const max = Math.ceil(raw / step) * step;
  const ticks = Array.from({ length: max / step + 1 }, (_, i) => i * step);
  const H = 220, pad = { l: 40, r: 8, t: 10, b: 30 };
  const band = (W - pad.l - pad.r) / PRIORITIES.length;
  const bw = Math.min(64, band * 0.62);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  return (
    <div className="chart" ref={box}>
      <svg width={W} height={H} role="img" aria-label={PRIORITIES.map((p, i) => `${p.label} ${values[i]}`).join(', ')}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.l - 8} y={y(t) + 4} className="tick" textAnchor="end">{t}</text>
          </g>
        ))}
        <line x1={pad.l} x2={pad.l} y1={pad.t} y2={y(0)} className="axis" />
        {PRIORITIES.map((p, i) => {
          const x = pad.l + band * i + (band - bw) / 2;
          const v = values[i];
          const top = y(v), h = y(0) - top;
          return (
            <g key={p.id} className="sum-bar" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => onPick(p.id)}>
              <rect x={pad.l + band * i} y={pad.t} width={band} height={H - pad.t - pad.b} fill="transparent" />
              {v > 0 && (
                <path d={h > 4 ? `M${x},${top + h} V${top + 4} q0,-4 4,-4 H${x + bw - 4} q4,0 4,4 V${top + h} Z` : `M${x},${top} h${bw} v${h} h${-bw} Z`}
                  fill={hover === i ? '#626f86' : '#8590a2'} />
              )}
            </g>
          );
        })}
      </svg>
      <div className="sum-bar-labels" style={{ paddingLeft: pad.l, paddingRight: pad.r }}>
        {PRIORITIES.map((p) => (
          <button key={p.id} className="link-plain" onClick={() => onPick(p.id)}>
            <PriorityIcon id={p.id} /> {p.label}
          </button>
        ))}
      </div>
      {hover !== null && (
        <div className="tooltip" style={{ left: Math.min(pad.l + band * hover + band / 2 + bw / 2 + 4, W - 120), top: y(values[hover]) }}>
          <strong>{PRIORITIES[hover].label}</strong>: {values[hover]} {values[hover] === 1 ? 'item' : 'items'}
        </div>
      )}
    </div>
  );
}

/** A gray track with a dark share bar, the share written in it as Jira does. */
function ShareBar({ share }: { share: number }) {
  const pct = Math.round(share * 100);
  return (
    <div className="sum-share" role="img" aria-label={`${pct}%`}>
      <i style={{ width: `${Math.max(share * 100, 1.5)}%` }} />
      <span className={pct >= 12 ? 'in' : 'out'} style={pct >= 12 ? undefined : { left: `calc(${Math.max(share * 100, 1.5)}% + 8px)` }}>
        {pct}%
      </span>
    </div>
  );
}

/** The project Summary, laid out like Jira's, for the running sprint only. */
export function Dashboard({ api, projectKey, onQuery, onBacklog, onOpen }: {
  api: Api;
  projectKey: string;
  onQuery: (q: string) => void;
  onBacklog: () => void;
  onOpen?: (ref: string) => void;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [who, setWho] = useState<string | null>(null); // a user id, "none", or everyone
  const [allPeople, setAllPeople] = useState(false);
  const [allActivity, setAllActivity] = useState(false);

  useEffect(() => {
    let live = true;
    api.dashboard(projectKey, who ?? undefined).then((d) => live && setData(d), (e) => live && setError(e.message));
    return () => { live = false; };
  }, [api, projectKey, who]);

  if (error) return <p className="error">{error}</p>;
  if (!data) return null;
  const sprint = data.sprint;
  if (!sprint) {
    return (
      <div className="dash">
        <section className="tile wide sum-empty">
          <h3>No sprint is running</h3>
          <p className="meta">The summary shows the running sprint only.</p>
          <button className="primary" onClick={onBacklog}>Plan and start a sprint</button>
        </section>
      </div>
    );
  }
  const p = data.project.key;
  const picked = data.workload.find((u) => (who === 'none' ? u.id === null : u.id === who));
  // Every number opens the same work in search, inside this sprint and for the picked person.
  const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const inSprint = `project = ${p} AND sprint = ${quote(sprint.name)}${
    who === 'none' ? ' AND assignee is empty' : picked?.email ? ` AND assignee = ${quote(picked.email)}` : ''}`;
  const left = daysLeft(sprint.endsOn);
  const byPoints = sprint.points > 0;
  const share = byPoints ? sprint.donePoints / sprint.points : sprint.items ? sprint.doneItems / sprint.items : 0;
  const total = data.states.reduce((n, s) => n + s.n, 0);
  const typesTotal = data.types.reduce((n, t) => n + t.n, 0);
  const teamTotal = data.workload.reduce((n, u) => n + u.n, 0);
  const today = new Date().toISOString().slice(0, 10);
  const people = data.workload.filter((u) => u.id !== null);
  const unassigned = data.workload.find((u) => u.id === null);
  const faces = people.slice(0, 6);
  const workload = allPeople ? data.workload : data.workload.slice(0, 5);
  const activity = allActivity ? data.activity : data.activity.slice(0, 5);

  const cards = [
    { n: data.counts.completed, what: 'completed', when: tr('in the last 7 days'), icon: 'good', q: `${inSprint} AND status = done AND statuschanged >= -7d` },
    { n: data.counts.updated, what: 'updated', when: tr('in the last 7 days'), icon: 'edit', q: `${inSprint} AND updated >= -7d` },
    { n: data.counts.created, what: 'created', when: tr('in the last 7 days'), icon: 'plus', q: `${inSprint} AND created >= -7d` },
    { n: data.counts.dueSoon, what: tr('due soon'), when: tr('in the next 7 days'), icon: 'clock', q: `${inSprint} AND status != done AND due >= ${today} AND due <= +7d` },
  ];

  let lastDay = '';
  return (
    <div className="sum">
      <div className="sum-filter">
        <div className="sum-faces" role="group" aria-label="Show one person's work">
          {faces.map((u) => (
            <button key={u.id} className={`sum-face ${who === u.id ? 'on' : ''}`} title={`${u.name} · ${u.n} ${u.n === 1 ? 'item' : 'items'}`}
              aria-pressed={who === u.id} onClick={() => setWho(who === u.id ? null : u.id)}>
              <Avatar name={u.name} size={30} />
            </button>
          ))}
          {unassigned && (
            <button className={`sum-face ${who === 'none' ? 'on' : ''}`} title={`Unassigned · ${unassigned.n}`}
              aria-pressed={who === 'none'} onClick={() => setWho(who === 'none' ? null : 'none')}>
              <Avatar name={tr('Unassigned')} unassigned size={30} />
            </button>
          )}
          {people.length > faces.length && <span className="sum-more">+{people.length - faces.length}</span>}
        </div>
        {who && (
          <button className="sum-chip" onClick={() => setWho(null)}>
            {picked?.name ?? 'Unassigned'} <Icon name="close" />
          </button>
        )}
        <span className="sum-scope meta">
          {sprint.name} · {shortDay(sprint.startsOn)} – {shortDay(sprint.endsOn)}
        </span>
      </div>

      <div className="sum-cards">
        {cards.map((c) => (
          <button key={c.what} className="sum-card" onClick={() => onQuery(c.q)}>
            <span className={`sum-card-ic ${c.icon}`}><Icon name={c.icon} /></span>
            <span>
              <b>{c.n} {c.what}</b>
              <span className="meta">{c.when}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="sum-grid">
        <section className="sum-tile">
          <h3>Status overview</h3>
          <p className="sum-sub">
            Get a snapshot of the status of your sprint's work items.{' '}
            <button className="link" onClick={() => onQuery(inSprint)}>View all work items</button>
          </p>
          <StatusDonut states={data.states} onPick={(name) => onQuery(`${inSprint} AND state = ${quote(name)}`)} />
        </section>

        <section className="sum-tile sum-sprint-card">
          <h3>{sprint.name}</h3>
          <p className="sum-sub">
            {shortDay(sprint.startsOn)} – {shortDay(sprint.endsOn)}
            {left !== null && ` · ${left > 1 ? `${left} days left` : left === 1 ? 'last day' : 'past its end date'}`}
          </p>
          {sprint.goal ? <p className="sprint-goal"><span>Goal</span>{sprint.goal}</p> : <p className="sprint-goal none">No sprint goal.</p>}
          <div className="sum-sprint-num">
            <b>{Math.round(share * 100)}%</b>
            <span className="meta">done{byPoints ? ' by story points' : ''}</span>
          </div>
          <div className="sprint-bar big" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
            <i style={{ width: `${share * 100}%` }} />
          </div>
          <dl className="sum-sprint-facts">
            {byPoints && (<><dt>Points</dt><dd>{sprint.donePoints} of {sprint.points} done</dd></>)}
            <dt>Work items</dt><dd>{sprint.doneItems} of {sprint.items} done</dd>
            <dt>Open bugs</dt>
            <dd>
              <button className="link" onClick={() => onQuery(`${inSprint} AND type = bug AND status != done`)}>
                {Object.values(data.openBugs).reduce((n, v) => n + v, 0)}
              </button>
            </dd>
          </dl>
          <button className="link" onClick={onBacklog}>Open the backlog</button>
        </section>

        <section className="sum-tile wide">
          <h3>Recent activity</h3>
          <p className="sum-sub">Stay up to date with what's happening in the sprint.</p>
          {data.activity.length === 0 && <p className="meta">Nothing has happened on this sprint's work yet.</p>}
          <ul className="sum-activity">
            {activity.map((a, i) => {
              const day = dayHeading(a.at);
              const head = day !== lastDay ? (lastDay = day) : null;
              return (
                <li key={`${a.at}-${i}`}>
                  {head && <h4>{head}</h4>}
                  <div className="sum-act">
                    <Avatar name={a.actor} size={28} />
                    <div>
                      <div className="sum-act-line">
                        <strong>{a.actor.startsWith('agent:') ? a.actor.slice(6) : a.actor}</strong> {describe(a)}{' '}
                        <button className="sum-ref" onClick={() => onOpen?.(a.ref)}>
                          <span className="mono">{a.ref}</span>: {a.title}
                        </button>
                        {a.state && a.stage && <span className={`sum-lozenge ${STAGE_LOZENGE[a.stage]}`}>{tr(a.state)}</span>}
                      </div>
                      <span className="meta" title={new Date(a.at).toLocaleString(locale)}>{ago(a.at)}</span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {data.activity.length > 5 && (
            <button className="link" onClick={() => setAllActivity((v) => !v)}>
              {allActivity ? 'Show less' : `Show more (${data.activity.length - 5})`}
            </button>
          )}
        </section>

        <section className="sum-tile">
          <h3>Priority breakdown</h3>
          <p className="sum-sub">Get a holistic view of how the sprint's work is being prioritized.</p>
          {total ? <PriorityBars counts={data.priorities} onPick={(id) => onQuery(`${inSprint} AND priority = ${id}`)} />
            : <p className="meta">No work items in this sprint yet.</p>}
        </section>

        <section className="sum-tile">
          <h3>Types of work</h3>
          <p className="sum-sub">
            Get a breakdown of the sprint's work items by their types.{' '}
            <button className="link" onClick={() => onQuery(inSprint)}>View all items</button>
          </p>
          {data.types.length === 0 && <p className="meta">No work items in this sprint yet.</p>}
          {data.types.length > 0 && (
            <table className="sum-dist">
              <thead><tr><th>Type</th><th>Distribution</th></tr></thead>
              <tbody>
                {data.types.map((t) => (
                  <tr key={t.name}>
                    <td>
                      <button className="link-plain" onClick={() => onQuery(`${inSprint} AND issuetype = ${quote(t.name)}`)}>
                        <TypeIcon base={t.base} subtask={t.subtask} /> {tr(t.name)}
                      </button>
                    </td>
                    <td title={`${t.n} ${t.n === 1 ? 'item' : 'items'}`}><ShareBar share={t.n / typesTotal} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="sum-tile">
          <h3>Team workload</h3>
          <p className="sum-sub">
            Monitor the capacity of your team.{' '}
            <button className="link" onClick={onBacklog}>Reassign work items to get the right balance</button>
          </p>
          {data.workload.length === 0 && <p className="meta">No work items in this sprint yet.</p>}
          {data.workload.length > 0 && (
            <table className="sum-dist">
              <thead><tr><th>Assignee</th><th>Work distribution</th></tr></thead>
              <tbody>
                {workload.map((u) => (
                  <tr key={u.id ?? 'none'}>
                    <td>
                      <button className="link-plain" title={u.email ?? undefined}
                        onClick={() => onQuery(`project = ${p} AND sprint = ${quote(sprint.name)} AND ${u.email ? `assignee = ${quote(u.email)}` : 'assignee is empty'}`)}>
                        <Avatar name={u.name} unassigned={u.id === null} /> {u.name}
                      </button>
                    </td>
                    <td title={`${u.n} ${u.n === 1 ? 'item' : 'items'}`}><ShareBar share={u.n / teamTotal} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {data.workload.length > 5 && (
            <button className="link" onClick={() => setAllPeople((v) => !v)}>
              {allPeople ? 'Show less' : `Show everyone (${data.workload.length})`}
            </button>
          )}
        </section>

        <section className="sum-tile">
          <h3>Epic progress</h3>
          <p className="sum-sub">
            See how the epics in this sprint are progressing at a glance.{' '}
            <button className="link" onClick={() => onQuery(`project = ${p} AND type = epic`)}>View all epics</button>
          </p>
          {data.epics.length === 0 ? <p className="meta">None of this sprint's work sits under an epic.</p> : (
            <>
              <div className="legend-inline sum-epic-legend">
                <span><i style={{ background: STAGE_COLOR.done }} />Done</span>
                <span><i style={{ background: STAGE_COLOR.in_progress }} />In progress</span>
                <span><i style={{ background: STAGE_COLOR.todo }} />To do</span>
              </div>
              <ul className="sum-epics">
                {data.epics.map((e) => {
                  const n = e.done + e.inProgress + e.todo;
                  const pct = Math.round((e.done / n) * 100);
                  return (
                    <li key={e.ref}>
                      <button className="link-plain sum-epic-name" onClick={() => onQuery(`${inSprint} AND epic = ${e.ref}`)}>
                        <Icon name="epic" className="type-ic epic" /> <span className="mono">{e.ref}</span> {e.title}
                      </button>
                      <div className="sum-epic-bar" role="img"
                        aria-label={`${e.done} done, ${e.inProgress} in progress, ${e.todo} to do`}
                        title={`${e.done} done · ${e.inProgress} in progress · ${e.todo} to do`}>
                        {e.done > 0 && <i style={{ flex: e.done, background: STAGE_COLOR.done }}>{pct >= 8 ? `${pct}%` : ''}</i>}
                        {e.inProgress > 0 && <i style={{ flex: e.inProgress, background: STAGE_COLOR.in_progress }} />}
                        {e.todo > 0 && <i style={{ flex: e.todo, background: STAGE_COLOR.todo }} />}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
      </div>

      <h2 className="sum-section">Testing in this sprint</h2>
      <div className="dash">
        <section className="tile">
          <h3>Open bugs in the sprint</h3>
          <div className="stats">
            {(['critical', 'major', 'minor'] as const).map((sev) => (
              <button key={sev} className={`stat sev-${sev}`}
                onClick={() => onQuery(`${inSprint} AND type = bug AND status != done AND severity = ${sev}`)}>
                <b>{data.openBugs[sev] ?? 0}</b>
                <span><i className="sev-dot" /> {tr(sev[0].toUpperCase() + sev.slice(1))}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="tile">
          <h3>Are the sprint's stories tested?</h3>
          <Segmented parts={COVERAGE_PARTS} counts={data.storyCoverage} />
          <button className="link" onClick={() => onQuery(`${inSprint} AND type = story AND coverage != full`)}>
            List stories that need tests
          </button>
        </section>

        <section className="tile wide">
          <h3>Test runs this sprint{data.runs.length ? ` (${data.runs.length})` : ''}</h3>
          {data.runs.length ? <RunTrend runs={data.runs} /> : <p className="meta">No test runs since the sprint started.</p>}
        </section>

        <section className="tile">
          <h3>Failing most often this sprint</h3>
          {data.mostFailing.length === 0 && <p className="meta">No failures in this sprint's runs.</p>}
          <ul className="plain">
            {data.mostFailing.map((f) => (
              <li key={f.ref}>
                <span className="mono">{f.ref}</span> {f.title}
                <div className="meta">
                  failed {f.failures} of {f.failures + f.passes} runs
                  {data.possiblyFlaky.includes(f.ref) && <span className="badge">possibly flaky</span>}
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="tile">
          <h3>Claimed right now</h3>
          {data.claims.length === 0 && <p className="meta">Nobody holds a claim on sprint work.</p>}
          <ul className="plain">
            {data.claims.map((c) => (
              <li key={c.holder}>
                <button className="link" onClick={() => onQuery(`${inSprint} AND claimedby = ${quote(c.holder)}`)}>{c.holder}</button>{' '}
                <span className="meta">{c.n} {c.n === 1 ? 'item' : 'items'}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

import { locale, tr } from './i18n';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  STATUSES,
  type Api,
  type CustomDashboard,
  type DashboardSummary,
  type GroupBy,
  type Project,
  type RenderedWidget,
  type Tone,
  type TrendPoint,
  type WidgetData,
  type WidgetSpec,
} from './api';
import { RunTrend } from './Dashboard';
import { Icon } from './icons';

const TYPES: { id: WidgetSpec['type']; label: string; hint: string }[] = [
  { id: 'count', label: tr('Number'), hint: tr('How many items match a query') },
  { id: 'breakdown', label: tr('Breakdown'), hint: tr('Matching items grouped by one field') },
  { id: 'trend', label: tr('Open over time'), hint: tr('Items open each day; a burndown for a sprint query') },
  { id: 'list', label: tr('List'), hint: tr('The top items a query finds') },
  { id: 'runs', label: tr('Test runs'), hint: tr('Results of a project’s recent runs') },
  { id: 'readiness', label: tr('Release readiness'), hint: tr('Go or no-go score for a release') },
];

const GROUPS: { id: GroupBy; label: string }[] = [
  { id: 'status', label: tr('Status') },
  { id: 'type', label: tr('Type') },
  { id: 'issuetype', label: tr('Issue type') },
  { id: 'priority', label: tr('Priority') },
  { id: 'severity', label: tr('Severity') },
  { id: 'assignee', label: tr('Assignee') },
  { id: 'sprint', label: tr('Sprint') },
  { id: 'component', label: tr('Component') },
  { id: 'release', label: tr('Release') },
  { id: 'coverage', label: tr('Test coverage') },
  { id: 'project', label: tr('Project') },
];

const STATUS_LABEL: Record<string, string> = Object.fromEntries(STATUSES.map((s) => [s.id, s.label]));
const label = (key: string) => STATUS_LABEL[key] ?? key.replace(/_/g, ' ');
const TONES: { id: Tone; label: string }[] = [
  { id: 'open', label: tr('Neutral') },
  { id: 'progress', label: tr('In progress') },
  { id: 'critical', label: tr('Needs attention') },
  { id: 'good', label: tr('Good') },
];

/** Status colors for the progress bar; each part is also named in its legend. */
const STATUS_COLOR: Record<string, string> = {
  done: 'var(--status-good)',
  in_review: '#a371f7',
  in_progress: 'var(--status-serious)',
  todo: '#8c929b',
  backlog: 'var(--neutral)',
};

/** Grid columns: numbers take a quarter row (or half), other widgets half (or the whole row). */
const span = (w: WidgetSpec) => (w.type === 'count' ? (w.width === 2 ? 2 : 1) : w.width === 2 ? 4 : 2);

const newId = () => Math.random().toString(36).slice(2, 10);

/** Custom dashboards: pick one, or build one from widgets that read live data. */
export function Dashboards({
  api,
  project,
  openId,
  onQuery,
  onOpen,
}: {
  api: Api;
  project: Project;
  /** Open this dashboard first, as picked from the top bar's Dashboards menu. */
  openId?: string;
  onQuery: (q: string) => void;
  onOpen: (ref: string) => void;
}) {
  const [list, setList] = useState<DashboardSummary[]>([]);
  const [current, setCurrent] = useState('');
  const [board, setBoard] = useState<CustomDashboard | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; name: string; shared: boolean; widgets: RenderedWidget[] } | null>(null);
  const [error, setError] = useState('');
  // The dashboard the person starts on after signing in, if any (otherwise For you).
  const [landing, setLanding] = useState<string | null>(null);
  useEffect(() => {
    api.home().then((h) => setLanding(h.landing), () => {});
  }, [api]);
  const startHere = async (id: string | null) => {
    try {
      setLanding((await api.setLanding(id)).landing);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const loadList = (select?: string) =>
    api.dashboards().then((l) => {
      setList(l);
      setCurrent((c) => select ?? (l.some((d) => d.id === c) ? c : l.some((d) => d.id === openId) ? openId! : l[0]?.id ?? ''));
    }, (e) => setError(e.message));

  useEffect(() => {
    loadList(openId);
  }, [api, openId]);

  useEffect(() => {
    setBoard(null);
    if (current) api.customDashboard(current).then(setBoard, (e) => setError(e.message));
  }, [api, current]);

  const startNew = () =>
    setEditing({
      id: null,
      name: tr(`${project.key} dashboard`),
      shared: false,
      widgets: [],
    });

  if (editing)
    return (
      <Builder
        api={api}
        project={project}
        initial={editing}
        onCancel={() => setEditing(null)}
        onSaved={(d) => {
          setEditing(null);
          setBoard(d);
          loadList(d.id);
        }}
        onDeleted={() => {
          setEditing(null);
          loadList('');
        }}
      />
    );

  const current_ = list.find((d) => d.id === current);
  return (
    <div className="board-page">
      <div className="board-head">
        <span className="board-icon">
          <Icon name="grid" />
        </span>
        <div>
          <h2>{board?.name ?? current_?.name ?? 'Dashboards'}</h2>
          <p className="meta">
            {board
              ? `${board.shared ? `Shared with the workspace by ${board.owner}` : 'Only you can see this'} · ${board.widgets.length} widgets`
              : 'Widgets over TQL queries, test runs and releases, with live data.'}
          </p>
        </div>
        <span className="spacer" />
        {board && (
          landing === board.id ? (
            <button title="You see this dashboard first when you sign in. Click to start on For you again" onClick={() => startHere(null)}>
              <Icon name="check" /> Your start page
            </button>
          ) : (
            <button title="See this dashboard first when you sign in, instead of For you" onClick={() => startHere(board.id)}>
              <Icon name="enter" /> Make it my start page
            </button>
          )
        )}
        {board?.canEdit && (
          <button onClick={() => setEditing({ id: board.id, name: board.name, shared: board.shared, widgets: board.widgets })}>
            Edit dashboard…
          </button>
        )}
        <button onClick={startNew}>
          <Icon name="plus" /> New dashboard
        </button>
      </div>
      {list.length > 1 && (
        <nav className="board-tabs" aria-label="Dashboards">
          {list.map((d) => (
            <button key={d.id} className={d.id === current ? 'active' : ''} onClick={() => setCurrent(d.id)}>
              {d.name}
              {!d.mine && <span className="meta"> · {d.owner.split('@')[0]}</span>}
            </button>
          ))}
        </nav>
      )}
      {error && <p className="error">{error}</p>}
      {list.length === 0 && <p className="empty-card">No dashboards yet. Make one with “New dashboard”.</p>}
      {board && (
        <div className="board-grid">
          {board.widgets.map((w) => (
            <Card key={w.id} widget={w}>
              <WidgetView widget={w} onQuery={onQuery} onOpen={onOpen} />
            </Card>
          ))}
          {board.widgets.length === 0 && <p className="empty-card">This dashboard has no widgets yet.</p>}
        </div>
      )}
    </div>
  );
}

/** A white card with an icon and title; a number card puts its title in its tone's color. */
function Card({ widget: w, tools, children }: { widget: RenderedWidget; tools?: ReactNode; children: ReactNode }) {
  const tone = w.type === 'count' ? (w.tone ?? 'open') : null;
  return (
    <section className={`wcard ${tone ? `stat-card tone-${tone}` : ''}`} style={{ gridColumn: `span ${span(w)}` }}>
      <header>
        <Icon name={tone ?? w.type} />
        <h3>{w.title}</h3>
        {tools && <span className="tools">{tools}</span>}
      </header>
      {children}
    </section>
  );
}

function Builder({
  api,
  project,
  initial,
  onCancel,
  onSaved,
  onDeleted,
}: {
  api: Api;
  project: Project;
  initial: { id: string | null; name: string; shared: boolean; widgets: RenderedWidget[] };
  onCancel: () => void;
  onSaved: (d: CustomDashboard) => void;
  onDeleted: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [shared, setShared] = useState(initial.shared);
  const [widgets, setWidgets] = useState<RenderedWidget[]>(initial.widgets);
  const [form, setForm] = useState<{ index: number | null; widget: WidgetSpec } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const strip = ({ data: _d, error: _e, ...spec }: RenderedWidget): WidgetSpec => spec as WidgetSpec;
  const move = (i: number, by: number) =>
    setWidgets((ws) => {
      const out = [...ws];
      const [w] = out.splice(i, 1);
      out.splice(Math.max(0, Math.min(out.length, i + by)), 0, w);
      return out;
    });

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      onSaved(await api.saveDashboard(initial.id, { name, shared, widgets: widgets.map(strip) }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="board-page">
      <div className="board-head">
        <span className="board-icon">
          <Icon name="grid" />
        </span>
        <div>
          <input className="dash-name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Dashboard name" />
          <label className="meta share">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Share with the workspace
          </label>
        </div>
        <span className="spacer" />
        {initial.id && (
          <button className="danger" onClick={() => api.deleteDashboard(initial.id!).then(onDeleted, (e) => setError(e.message))}>
            Delete
          </button>
        )}
        <button onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={busy || !name.trim()} onClick={save}>
          {busy ? 'Saving…' : 'Save dashboard'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}

      {form ? (
        <WidgetForm
          api={api}
          project={project}
          initial={form.widget}
          isNew={form.index === null}
          onCancel={() => setForm(null)}
          onDone={(w) => {
            setWidgets((ws) => (form.index === null ? [...ws, w] : ws.map((x, i) => (i === form.index ? w : x))));
            setForm(null);
          }}
        />
      ) : (
        <button
          className="add-widget"
          onClick={() => setForm({ index: null, widget: { id: newId(), type: 'count', title: '', query: `project = ${project.key}` } })}
        >
          <Icon name="plus" /> Add widget
        </button>
      )}

      <div className="board-grid editing">
        {widgets.map((w, i) => (
          <Card
            key={w.id}
            widget={w}
            tools={
              <>
                <button className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} title="Move earlier" aria-label="Move earlier">
                  <Icon name="up" />
                </button>
                <button className="icon-btn" disabled={i === widgets.length - 1} onClick={() => move(i, 1)} title="Move later" aria-label="Move later">
                  <Icon name="down" />
                </button>
                <button
                  className="icon-btn"
                  title={w.width === 2 ? 'Make it smaller' : 'Make it wider'}
                  aria-label={w.width === 2 ? 'Make it smaller' : 'Make it wider'}
                  onClick={() => setWidgets((ws) => ws.map((x, j) => (j === i ? { ...x, width: x.width === 2 ? 1 : 2 } : x)))}
                >
                  <Icon name="width" />
                </button>
                <button className="icon-btn" title="Edit" aria-label="Edit" onClick={() => setForm({ index: i, widget: strip(w) })}>
                  <Icon name="edit" />
                </button>
                <button className="icon-btn" title="Remove" aria-label="Remove" onClick={() => setWidgets((ws) => ws.filter((_, j) => j !== i))}>
                  <Icon name="trash" />
                </button>
              </>
            }
          >
            <WidgetView widget={w} onQuery={() => {}} onOpen={() => {}} />
          </Card>
        ))}
        {widgets.length === 0 && !form && <p className="empty-card">Add a widget to start.</p>}
      </div>
    </div>
  );
}

function WidgetForm({
  api,
  project,
  initial,
  isNew,
  onCancel,
  onDone,
}: {
  api: Api;
  project: Project;
  initial: WidgetSpec;
  isNew: boolean;
  onCancel: () => void;
  onDone: (w: RenderedWidget) => void;
}) {
  const [w, setW] = useState<WidgetSpec>(initial);
  const [preview, setPreview] = useState<RenderedWidget | null>(null);
  const [error, setError] = useState('');
  const query = 'query' in w ? w.query : '';

  const setType = (type: WidgetSpec['type']) => {
    const base = { id: w.id, title: w.title, width: w.width };
    const q = query || `project = ${project.key}`;
    const next: Record<WidgetSpec['type'], WidgetSpec> = {
      count: { ...base, type: 'count', query: q },
      breakdown: { ...base, type: 'breakdown', query: q, groupBy: 'status' },
      trend: { ...base, type: 'trend', query: q, days: 14, width: 2 },
      list: { ...base, type: 'list', query: q, limit: 10 },
      runs: { ...base, type: 'runs', project: project.key, limit: 10, width: 2 },
      readiness: { ...base, type: 'readiness', releaseId: project.releases[0]?.id ?? '' },
    };
    setW(next[type]);
    setPreview(null);
  };
  const patch = (p: Partial<Record<string, unknown>>) => {
    setW((x) => ({ ...x, ...p }) as WidgetSpec);
    setPreview(null);
  };
  const titled = (): WidgetSpec => ({ ...w, title: w.title.trim() || TYPES.find((t) => t.id === w.type)!.label });

  const run = async () => {
    setError('');
    try {
      setPreview(await api.previewWidget(titled()));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section className="wcard widget-form">
      <header>
        <Icon name="plus" />
        <h3>{isNew ? 'Add a widget' : 'Edit widget'}</h3>
      </header>
      <div className="types">
        {TYPES.map((t) => (
          <button key={t.id} className={w.type === t.id ? 'active' : ''} onClick={() => setType(t.id)} title={t.hint}>
            <b>
              <Icon name={t.id} /> {t.label}
            </b>
            <span>{t.hint}</span>
          </button>
        ))}
      </div>
      <div className="fields">
        <label>
          Title
          <input value={w.title} placeholder={TYPES.find((t) => t.id === w.type)!.label} onChange={(e) => patch({ title: e.target.value })} />
        </label>
        {'query' in w && (
          <label className="grow">
            TQL query
            <input className="tql" value={w.query} onChange={(e) => patch({ query: e.target.value })} />
          </label>
        )}
        {w.type === 'count' && (
          <label>
            Color
            <select value={w.tone ?? 'open'} onChange={(e) => patch({ tone: e.target.value })}>
              {TONES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {w.type === 'breakdown' && (
          <label>
            Group by
            <select value={w.groupBy} onChange={(e) => patch({ groupBy: e.target.value })}>
              {GROUPS.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {w.type === 'trend' && (
          <label>
            Days
            <select value={w.days ?? 14} onChange={(e) => patch({ days: Number(e.target.value) })}>
              {[7, 14, 30, 60, 90].map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
        )}
        {(w.type === 'list' || w.type === 'runs') && (
          <label>
            Show
            <input type="number" min={w.type === 'runs' ? 3 : 1} max={w.type === 'runs' ? 30 : 25} value={w.limit ?? 10} onChange={(e) => patch({ limit: Number(e.target.value) })} />
          </label>
        )}
        {w.type === 'runs' && (
          <label>
            Project
            <input value={w.project} onChange={(e) => patch({ project: e.target.value.trim().toUpperCase() })} />
          </label>
        )}
        {w.type === 'readiness' && (
          <label>
            Release
            <select value={w.releaseId} onChange={(e) => patch({ releaseId: e.target.value })}>
              {project.releases.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {w.type === 'trend' && (
        <p className="meta">
          Counts items that were not done at the end of each day. Leave status out of the query: it filters on today’s status.
        </p>
      )}
      <div className="actions">
        <button onClick={run}>Preview</button>
        <button className="primary" disabled={!preview || !!preview.error} onClick={() => onDone(preview!)}>
          {isNew ? 'Add to dashboard' : 'Update widget'}
        </button>
        <button onClick={onCancel}>Cancel</button>
      </div>
      {error && <p className="error">{error}</p>}
      {preview && (
        <div className="board-grid preview">
          <Card widget={preview}>
            <WidgetView widget={preview} onQuery={() => {}} onOpen={() => {}} />
          </Card>
        </div>
      )}
    </section>
  );
}

function WidgetView({ widget: w, onQuery, onOpen }: { widget: RenderedWidget; onQuery: (q: string) => void; onOpen: (ref: string) => void }) {
  if (w.error) return <p className="error">{w.error}</p>;
  const d = w.data as WidgetData;
  switch (w.type) {
    case 'count':
      return (
        <button className="big-number" onClick={() => onQuery(w.query)} title="Open in search">
          {d.count}
        </button>
      );
    case 'breakdown':
      return w.groupBy === 'status' ? <Progress groups={d.groups ?? []} /> : <Bars groups={d.groups ?? []} total={d.total} />;
    case 'trend':
      return <OpenLine points={d.points ?? []} />;
    case 'list':
      return (
        <>
          <ul className="rows">
            {d.items!.map((i) => (
              <li key={i.ref} onClick={() => onOpen(i.ref)}>
                <span className={`type-dot ${i.type}`} title={i.type} />
                <span className="ref">{i.ref}</span>
                <span className="row-title">{i.title}</span>
                {i.priority !== 'none' && <span className={`pill prio-${i.priority}`}>{tr(i.priority)}</span>}
                <span className="pill">{label(i.status)}</span>
              </li>
            ))}
          </ul>
          {d.total! > d.items!.length && (
            <button className="link more" onClick={() => onQuery(w.query)}>
              See all {d.total}
            </button>
          )}
          {d.total === 0 && <p className="meta">Nothing matches.</p>}
        </>
      );
    case 'runs':
      return <RunTrend runs={d.runs ?? []} />;
    case 'readiness':
      return (
        <div className={`readiness ${d.verdict}`}>
          <div className="readiness-score">
            <b>{d.score}</b>
            <span className="pill verdict">{d.verdict === 'go' ? '✓ Go' : '✕ No-go'}</span>
          </div>
          <div className="meter" role="img" aria-label={`Score ${d.score} of 100; 80 is needed`}>
            <span style={{ width: `${d.score}%` }} />
            <i style={{ left: '80%' }} title="80 is needed" />
          </div>
          <ul className="reasons">
            {d.reasons!.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      );
  }
}

/** One segmented bar of items by status, in workflow order, with a named legend. */
function Progress({ groups }: { groups: { key: string; n: number }[] }) {
  const total = groups.reduce((n, g) => n + g.n, 0);
  if (!total) return <p className="meta">Nothing matches.</p>;
  const done = groups.find((g) => g.key === 'done')?.n ?? 0;
  const shown = [...groups].reverse(); // done first, like a progress bar fills
  return (
    <>
      <div className="progress-bar" role="img" aria-label={shown.map((g) => `${label(g.key)} ${g.n}`).join(', ')}>
        {shown.map((g) => (
          <span key={g.key} style={{ flex: g.n, background: STATUS_COLOR[g.key] ?? 'var(--neutral)' }} title={`${label(g.key)}: ${g.n}`} />
        ))}
      </div>
      <div className="progress-legend">
        {shown.map((g) => (
          <span key={g.key}>
            <i style={{ background: STATUS_COLOR[g.key] ?? 'var(--neutral)' }} />
            {label(g.key)} {g.n}
          </span>
        ))}
        <b className="pct">{Math.round((done / total) * 100)}% done</b>
      </div>
    </>
  );
}

/**
 * One bar per group, one hue, each showing its share of all matching items. `total` is the
 * item count, which is less than the groups' sum when an item can be in several (components).
 */
function Bars({ groups, total: items }: { groups: { key: string; n: number }[]; total?: number }) {
  if (!groups.length) return <p className="meta">Nothing matches.</p>;
  const total = items || groups.reduce((n, g) => n + g.n, 0);
  return (
    <div className="bars">
      {groups.map((g) => (
        <div key={g.key} className="bar-row" title={`${label(g.key)}: ${g.n} of ${total}`}>
          <div className="bar-head">
            <span>{label(g.key)}</span>
            <span className="meta">
              {g.n}/{total}
            </span>
          </div>
          <div className="bar-track">
            <span className="bar" style={{ width: `${Math.max(2, (g.n / total) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A line of how many items were open each day, with a crosshair tooltip and a table view. */
function OpenLine({ points }: { points: TrendPoint[] }) {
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
  if (!points.length) return <p className="meta">No data.</p>;

  const H = 180, pad = { l: 32, r: 12, t: 10, b: 22 };
  const max = Math.max(...points.map((p) => p.open), 1);
  const x = (i: number) => pad.l + ((W - pad.l - pad.r) * i) / Math.max(points.length - 1, 1);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const ticks = [0, Math.round(max / 2), max].filter((v, i, a) => a.indexOf(v) === i);
  const short = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  const labelled = [0, Math.floor((points.length - 1) / 2), points.length - 1];
  const last = points[points.length - 1];

  return (
    <div>
      <div className="legend">
        <span>
          Open now <b>{last.open}</b>
        </span>
        <span>
          Finished in this period <b>{points.reduce((n, p) => n + p.done, 0)}</b>
        </span>
        <button className="link" onClick={() => setTable((t) => !t)}>
          {table ? 'Show chart' : 'Show table'}
        </button>
      </div>
      {table ? (
        <table className="results compact">
          <thead>
            <tr>
              <th>Day</th>
              <th>Open at end of day</th>
              <th>Created</th>
              <th>Finished</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.day}>
                <td>{short(p.day)}</td>
                <td>{p.open}</td>
                <td>{p.created}</td>
                <td>{p.done}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="chart" ref={box}>
          <svg
            width={W}
            height={H}
            role="img"
            aria-label={`Open items per day, from ${points[0].open} to ${last.open}`}
            onMouseMove={(e) => {
              const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
              const i = Math.round(((e.clientX - r.left - pad.l) / (W - pad.l - pad.r)) * (points.length - 1));
              setHover(Math.max(0, Math.min(points.length - 1, i)));
            }}
            onMouseLeave={() => setHover(null)}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="grid" />
                <text x={pad.l - 6} y={y(t) + 4} className="tick" textAnchor="end">
                  {t}
                </text>
              </g>
            ))}
            {labelled.map((i) => (
              <text key={i} x={x(i)} y={H - 6} className="tick" textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}>
                {short(points[i].day)}
              </text>
            ))}
            <path
              d={points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.open)}`).join(' ')}
              fill="none"
              stroke="var(--series-1)"
              strokeWidth={2}
              strokeLinejoin="round"
            />
            {hover !== null && (
              <>
                <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} className="crosshair" />
                <circle cx={x(hover)} cy={y(points[hover].open)} r={4} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} />
              </>
            )}
          </svg>
          {hover !== null && (
            <div className="tooltip" style={{ left: Math.min(x(hover) + 10, W - 160) }}>
              <strong>{short(points[hover].day)}</strong>
              <div>Open at end of day: {points[hover].open}</div>
              <div>Created: {points[hover].created}</div>
              <div>Finished: {points[hover].done}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

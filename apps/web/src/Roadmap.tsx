import { locale, tr } from './i18n';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Api, Roadmap as RoadmapData, RoadmapChild, RoadmapCompleted, RoadmapEpic, Status } from './api';
import { Icon } from './icons';

const HEALTH: Record<RoadmapEpic['health'], string> = {
  done: tr('Done'),
  late: tr('Late'),
  at_risk: tr('At risk'),
  on_track: tr('On track'),
  unscheduled: tr('No end date'),
};

const FROM: Record<string, string> = {
  set: tr('set on the epic'),
  release: tr('from its release'),
  sprints: tr('from its sprints'),
  created: tr('from when it was created'),
};

const COMPLETED: { id: RoadmapCompleted; label: string }[] = [
  { id: 'hide', label: tr('Hide done epics') },
  { id: '1m', label: tr('Done in the last month') },
  { id: '3m', label: tr('Done in the last 3 months') },
  { id: '6m', label: tr('Done in the last 6 months') },
  { id: 'all', label: tr('Show all done epics') },
];

type Zoom = 'weeks' | 'months' | 'quarters';
/** Days that fit in the visible timeline at each zoom: six weeks, six months, five quarters. */
const SPAN_DAYS: Record<Zoom, number> = { weeks: 42, months: 182, quarters: 456 };

type Category = 'todo' | 'progress' | 'done';
const CATEGORY: Record<Status, Category> = { backlog: 'todo', todo: 'todo', in_progress: 'progress', in_review: 'progress', done: 'done' };
const CATEGORY_LABEL: Record<Category, string> = { todo: tr('To do'), progress: tr('In progress'), done: tr('Done') };

const LEFT = 340;
const DAY = 86_400_000;
const dn = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY);
const iso = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
const fmt = (d: string) => new Date(dn(d) * DAY).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtY = (d: string) => new Date(dn(d) * DAY).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function monthStart(n: number, back = 0, step = 1): number {
  const d = new Date(n * DAY);
  const m = d.getUTCMonth() - back;
  return Math.round(Date.UTC(d.getUTCFullYear(), m - (((m % step) + step) % step), 1) / DAY);
}
const addM = (n: number, months: number) => {
  const d = new Date(n * DAY);
  return Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1) / DAY);
};

/** Calendar units (weeks, months, quarters, years) between two days, each with a label. */
function units(kind: 'week' | 'month' | 'quarter' | 'year', from: number, to: number) {
  const out: { start: number; end: number; label: string }[] = [];
  let s = kind === 'week' ? from - ((new Date(from * DAY).getUTCDay() + 6) % 7) : monthStart(from, 0, kind === 'month' ? 1 : kind === 'quarter' ? 3 : 12);
  while (s <= to) {
    const e = kind === 'week' ? s + 7 : addM(s, kind === 'month' ? 1 : kind === 'quarter' ? 3 : 12);
    const d = new Date(s * DAY);
    const label =
      kind === 'week' ? fmt(iso(s))
      : kind === 'month' ? d.toLocaleDateString(locale, { month: 'short', timeZone: 'UTC' })
      : kind === 'quarter' ? `Q${Math.floor(d.getUTCMonth() / 3) + 1}`
      : String(d.getUTCFullYear());
    out.push({ start: s, end: e, label });
    s = e;
  }
  return out;
}

type Project = RoadmapData['projects'][number];
type Row =
  | { kind: 'project'; p: Project }
  | { kind: 'sprints'; p: Project }
  | { kind: 'releases'; p: Project }
  | { kind: 'epic'; p: Project; e: RoadmapEpic }
  | { kind: 'child'; p: Project; e: RoadmapEpic; c: RoadmapChild }
  | { kind: 'child-note'; e: RoadmapEpic; text: string }
  | { kind: 'create-child'; p: Project; e: RoadmapEpic }
  | { kind: 'create-epic'; p: Project }
  | { kind: 'note'; p: Project; text: string };
const HEIGHT: Record<Row['kind'], number> = {
  project: 36, sprints: 30, releases: 30, epic: 48, child: 38, 'child-note': 34, 'create-child': 36, 'create-epic': 40, note: 38,
};

/**
 * The roadmap, laid out like Jira's timeline: epics down the left with their progress, bars on a
 * calendar that shows about six months at a time and scrolls both ways, sprints and releases on
 * top, dependencies drawn as arrows. Open an epic to see its child items, drag a bar to move it or
 * its ends to change its dates. Done epics are hidden unless the "completed" setting keeps them.
 */
export function Roadmap({
  api, projectKey, onOpen, refresh,
}: { api: Api; projectKey: string; onOpen: (ref: string) => void; refresh: number }) {
  const [projects, setProjects] = useState<{ key: string; name: string }[]>([]);
  useEffect(() => {
    api.projects().then(setProjects, () => {});
  }, [api]);
  const [keys, setKeys] = useState<string[]>(() => {
    const saved = localStorage.getItem('trace.roadmap');
    return saved ? saved.split(',').filter(Boolean) : [projectKey];
  });
  const [completed, setCompleted] = useState<RoadmapCompleted>(() => (localStorage.getItem('trace.roadmap.completed') as RoadmapCompleted) || 'hide');
  const [zoom, setZoom] = useState<Zoom>(() => (localStorage.getItem('trace.roadmap.zoom') as Zoom) || 'months');
  const [text, setText] = useState('');
  const [category, setCategory] = useState<'' | Category>('');
  const [owner, setOwner] = useState('');
  const [showLinks, setShowLinks] = useState(true);
  const [data, setData] = useState<RoadmapData | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [open, setOpenEpics] = useState<Set<string>>(new Set());
  const [children, setChildren] = useState<Record<string, RoadmapChild[] | 'loading' | { error: string }>>({});

  const load = useCallback(
    () => api.roadmap(keys, completed).then((d) => (setData(d), setError('')), (e) => setError((e as Error).message)),
    [api, keys, completed],
  );
  useEffect(() => {
    load();
  }, [load, refresh]);
  useEffect(() => localStorage.setItem('trace.roadmap', keys.join(',')), [keys]);
  useEffect(() => localStorage.setItem('trace.roadmap.completed', completed), [completed]);
  useEffect(() => localStorage.setItem('trace.roadmap.zoom', zoom), [zoom]);

  const loadChildren = useCallback(
    (ref: string) => {
      setChildren((c) => ({ ...c, [ref]: c[ref] && c[ref] !== 'loading' ? c[ref] : 'loading' }));
      api.roadmapChildren(ref).then(
        (rows) => setChildren((c) => ({ ...c, [ref]: rows })),
        (e) => setChildren((c) => ({ ...c, [ref]: { error: (e as Error).message } })),
      );
    },
    [api],
  );
  // Open epics show fresh children whenever the roadmap reloads (an item panel closed, a bar moved).
  useEffect(() => {
    for (const ref of open) loadChildren(ref);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  const toggleEpic = (ref: string) =>
    setOpenEpics((s) => {
      const n = new Set(s);
      if (n.has(ref)) n.delete(ref);
      else {
        n.add(ref);
        loadChildren(ref);
      }
      return n;
    });

  const toggleProject = (key: string) =>
    setKeys((ks) => (ks.includes(key) ? (ks.length > 1 ? ks.filter((k) => k !== key) : ks) : [...ks, key].sort()));

  // The visible width of the calendar sets how many pixels a day gets at each zoom.
  const scroller = useRef<HTMLDivElement>(null);
  const [viewW, setViewW] = useState(900);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewW(Math.max(el.clientWidth - LEFT, 320)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [data === null]);
  const ppd = viewW / SPAN_DAYS[zoom];

  // The calendar runs a quarter or more either side of the work, so there is room to scroll.
  const range = useMemo(() => {
    if (!data) return null;
    const from = monthStart(addM(dn(data.from), -3), 0, 3);
    const to = addM(monthStart(addM(dn(data.to), 6), 0, 3), 0) - 1;
    return { from, to, days: to - from + 1 };
  }, [data]);
  const x = (d: string | number) => ((typeof d === 'number' ? d : dn(d)) - (range?.from ?? 0)) * ppd;
  const trackW = range ? range.days * ppd : 0;

  // When the calendar grows at the start (an epic moved earlier), keep the same days in view.
  const lastFrom = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!range) return;
    const el = scroller.current;
    if (el && lastFrom.current !== null && lastFrom.current !== range.from) el.scrollLeft += (lastFrom.current - range.from) * ppd;
    lastFrom.current = range.from;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range?.from]);

  const scrollToToday = useCallback(() => {
    const el = scroller.current;
    if (!el || !data || !range) return;
    el.scrollTo({ left: Math.max(0, x(data.today) - viewW * 0.25), behavior: 'auto' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.today, range?.from, ppd, viewW]);
  const scrolledOnce = useRef<string>('');
  useEffect(() => {
    if (!data) return;
    const k = `${zoom}|${keys.join(',')}|${Math.round(viewW / 50)}`;
    if (scrolledOnce.current === k) return;
    scrolledOnce.current = k;
    scrollToToday();
  }, [data, zoom, keys, viewW, scrollToToday]);

  // Dragging a bar: move it, or pull its start or end. Days snap to whole days.
  const [drag, setDrag] = useState<{ ref: string; mode: 'move' | 'start' | 'end'; x0: number; start: number; end: number; dx: number } | null>(null);
  const [pending, setPending] = useState<Record<string, { start: string; end: string }>>({});
  const span = (e: RoadmapEpic) => {
    const p = pending[e.ref];
    let start = dn(p?.start ?? e.start);
    let end = p ? dn(p.end) : e.end ? dn(e.end) : start + 27;
    if (drag?.ref === e.ref) {
      const d = Math.round(drag.dx / ppd);
      if (drag.mode === 'move') [start, end] = [drag.start + d, drag.end + d];
      else if (drag.mode === 'start') [start, end] = [Math.min(drag.start + d, drag.end), drag.end];
      else [start, end] = [drag.start, Math.max(drag.end + d, drag.start)];
    }
    return { start, end };
  };
  const save = async (ref: string, start: number, end: number) => {
    setPending((p) => ({ ...p, [ref]: { start: iso(start), end: iso(end) } }));
    try {
      await api.setDates(ref, { startDate: iso(start), dueDate: iso(end) });
      setNotice(tr(`${ref} now runs ${fmtY(iso(start))} to ${fmtY(iso(end))}.`));
      await load();
    } catch (err) {
      setNotice(tr(`Couldn't change ${ref}'s dates: ${(err as Error).message}`));
    }
    setPending((p) => {
      const n = { ...p };
      delete n[ref];
      return n;
    });
  };

  const [creating, setCreating] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const create = async (key: string, parentRef?: string) => {
    const title = draft.trim();
    if (!title) return setCreating(null);
    try {
      const item = await api.createItem(key, parentRef ? { type: 'story', title, parentRef } : { type: 'epic', title });
      setDraft('');
      setNotice(tr(`Created ${item.ref ?? title}.`));
      await load();
    } catch (err) {
      setNotice(tr(`Couldn't create it: ${(err as Error).message}`));
    }
  };

  const owners = useMemo(
    () => [...new Set((data?.projects ?? []).flatMap((p) => p.epics.map((e) => e.owner)).filter((o): o is string => !!o))].sort(),
    [data],
  );

  if (error) return <p className="error">{error}</p>;
  if (!data || !range) return <p className="meta">Loading the roadmap…</p>;

  const q = text.trim().toLowerCase();
  const visible = (e: RoadmapEpic) =>
    (!q || e.title.toLowerCase().includes(q) || e.ref.toLowerCase().includes(q)) &&
    (!category || CATEGORY[e.status] === category) &&
    (!owner || (owner === '-' ? !e.owner : e.owner === owner));

  const rows: Row[] = [];
  const portfolio = data.projects.length > 1;
  for (const p of data.projects) {
    if (portfolio) rows.push({ kind: 'project', p });
    if (p.sprints.length) rows.push({ kind: 'sprints', p });
    if (p.releases.some((r) => r.date)) rows.push({ kind: 'releases', p });
    const epics = p.epics.filter(visible);
    for (const e of epics) {
      rows.push({ kind: 'epic', p, e });
      if (!open.has(e.ref)) continue;
      const kids = children[e.ref];
      if (!kids || kids === 'loading') rows.push({ kind: 'child-note', e, text: tr('Loading…') });
      else if ('error' in kids) rows.push({ kind: 'child-note', e, text: kids.error });
      else {
        if (!kids.length) rows.push({ kind: 'child-note', e, text: tr('No child items yet.') });
        for (const c of kids) rows.push({ kind: 'child', p, e, c });
      }
      rows.push({ kind: 'create-child', p, e });
    }
    if (!epics.length)
      rows.push({ kind: 'note', p, text: tr(p.epics.length ? 'No epics match these filters.' : p.hiddenDone ? 'Every epic here is done.' : 'No epics yet.') });
    rows.push({ kind: 'create-epic', p });
  }
  const ys = new Map<string, number>();
  let y = 0;
  for (const r of rows) {
    if (r.kind === 'epic') ys.set(r.e.ref, y + HEIGHT.epic / 2);
    y += HEIGHT[r.kind];
  }
  const bodyH = y;

  const lower = zoom === 'weeks' ? units('week', range.from, range.to) : zoom === 'months' ? units('month', range.from, range.to) : units('quarter', range.from, range.to);
  const upper = zoom === 'weeks' ? units('month', range.from, range.to) : zoom === 'months' ? units('quarter', range.from, range.to) : units('year', range.from, range.to);
  const upperLabel = (u: { start: number; label: string }) => {
    const d = new Date(u.start * DAY);
    return zoom === 'weeks' ? d.toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
      : zoom === 'months' ? `${u.label} ${d.getUTCFullYear()}`
      : u.label;
  };
  const todayX = x(data.today);
  const counts = data.projects.flatMap((p) => p.epics).reduce<Record<string, number>>((c, e) => ((c[e.health] = (c[e.health] ?? 0) + 1), c), {});
  const hidden = data.projects.reduce((n, p) => n + p.hiddenDone, 0);

  // Dependency arrows: from the end of the blocking epic to the start of the one it blocks.
  const shown = new Map(rows.flatMap((r) => (r.kind === 'epic' ? [[r.e.ref, r.e] as const] : [])));
  const arrows = showLinks
    ? [...shown.values()].flatMap((e) =>
        e.blocks.filter((b) => shown.has(b)).map((b) => {
          const a = span(e);
          const t = span(shown.get(b)!);
          return { key: `${e.ref}>${b}`, from: e.ref, to: b, x1: x(a.end + 1), y1: ys.get(e.ref)!, x2: x(t.start), y2: ys.get(b)!, late: a.end >= t.start };
        }),
      )
    : [];

  const createRow = (key: string, id: string, label: string, parentRef?: string, indent = false) =>
    creating === id ? (
      <form
        className={`rm-create-form ${indent ? 'indent' : ''}`}
        onSubmit={(ev) => {
          ev.preventDefault();
          create(key, parentRef);
        }}
      >
        <span className={`type-badge ${parentRef ? 'story' : 'epic'}`}><Icon name={parentRef ? 'story' : 'epic'} /></span>
        <input
          autoFocus
          value={draft}
          placeholder={parentRef ? 'What needs to be done?' : 'Name the epic'}
          aria-label={label}
          onChange={(ev) => setDraft(ev.target.value)}
          onBlur={() => !draft.trim() && setCreating(null)}
          onKeyDown={(ev) => ev.key === 'Escape' && (setCreating(null), setDraft(''))}
        />
      </form>
    ) : (
      <button className={`rm-create ${indent ? 'indent' : ''}`} onClick={() => (setCreating(id), setDraft(''))}>
        <Icon name="plus" /> {label}
      </button>
    );

  const renderRow = (r: Row, i: number) => {
    const h = HEIGHT[r.kind];
    let left: ReactNode = null;
    let track: ReactNode = null;
    let cls = '';
    switch (r.kind) {
      case 'project':
        cls = 'rm-project';
        left = (
          <>
            <strong>{r.p.name}</strong> <span className="meta">{r.p.key}</span>
          </>
        );
        break;
      case 'sprints':
        cls = 'rm-lane';
        left = <span className="rm-lane-label">Sprints</span>;
        track = r.p.sprints.map((s) => (
          <span
            key={s.name + s.start}
            className={`rm-sprint ${s.state}`}
            style={{ left: x(s.start), width: Math.max((dn(s.end) - dn(s.start) + 1) * ppd - 3, 6) }}
            title={`${s.name}: ${fmtY(s.start)} to ${fmtY(s.end)}${s.state === 'active' ? ' (active)' : s.state === 'closed' ? ' (complete)' : ''}`}
          >
            {s.name}
          </span>
        ));
        break;
      case 'releases':
        cls = 'rm-lane';
        left = <span className="rm-lane-label">Releases</span>;
        track = r.p.releases
          .filter((rel) => rel.date)
          .map((rel) => (
            <span
              key={rel.name}
              className={`rm-release ${rel.status}`}
              style={{ left: x(rel.date!) }}
              title={`${rel.name}, ${fmtY(rel.date!)}: ${rel.done} of ${rel.items} items done${rel.status === 'released' ? ', released' : ''}`}
            >
              <b /> {rel.name}
            </span>
          ));
        break;
      case 'epic': {
        const e = r.e;
        const isOpen = open.has(e.ref);
        const pr = e.progress;
        const todo = pr.total - pr.done - pr.inProgress;
        const { start, end } = span(e);
        const sched = !!e.end || !!pending[e.ref] || drag?.ref === e.ref;
        const borrowed = !(e.startFrom === 'set' && e.endFrom === 'set') && !pending[e.ref] && drag?.ref !== e.ref;
        const pct = pr.total ? Math.round((pr.done / pr.total) * 100) : 0;
        const tip = [
          `${e.ref} ${e.title}`,
          tr(`${fmtY(e.start)} (${FROM[e.startFrom]}) to ${e.end ? `${fmtY(e.end)} (${FROM[e.endFrom!]})` : 'no end date yet'}`),
          tr(`${pr.done} of ${pr.total} child items done${e.openBugs ? `, ${e.openBugs} open bug${e.openBugs === 1 ? '' : 's'}` : ''}`),
          HEALTH[e.health],
          tr('Drag to move, drag an end to change a date, click to open.'),
        ].join('\n');
        cls = `rm-epic ${e.status === 'done' ? 'is-done' : ''}`;
        left = (
          <>
            <button className="rm-twisty" onClick={() => toggleEpic(e.ref)} aria-expanded={isOpen} aria-label={`${isOpen ? 'Hide' : 'Show'} ${e.ref}'s child items`}>
              <Icon name="chevron" className={isOpen ? '' : 'turned'} />
            </button>
            <span className="type-badge epic"><Icon name="epic" /></span>
            <button className="rm-name" onClick={() => onOpen(e.ref)} title={`${e.ref} ${e.title}`}>
              <span className="rm-title-line">
                <span className="mono">{e.ref}</span> <span className="title">{e.title}</span>
                {e.status === 'done' && <span className="sum-lozenge done">Done</span>}
              </span>
              <span
                className="rm-progress"
                title={pr.total ? `${pr.done} done, ${pr.inProgress} in progress, ${todo} to do` : 'No child items yet'}
                aria-label={pr.total ? `${pct}% done` : 'No child items yet'}
              >
                {pr.total > 0 && (
                  <>
                    <i className="done" style={{ flexGrow: pr.done }} />
                    <i className="progress" style={{ flexGrow: pr.inProgress }} />
                    <i className="todo" style={{ flexGrow: todo }} />
                  </>
                )}
              </span>
            </button>
          </>
        );
        const w = Math.max((end - start + 1) * ppd, 8);
        track = (
          <>
            <button
              className={`rm-bar ${e.health} ${sched ? '' : 'open-end'} ${borrowed ? 'borrowed' : ''} ${drag?.ref === e.ref ? 'dragging' : ''}`}
              style={{ left: x(start), width: w }}
              title={drag ? undefined : tip}
              onPointerDown={(ev) => {
                if (ev.button !== 0) return;
                const handle = (ev.target as HTMLElement).dataset.handle as 'start' | 'end' | undefined;
                const s = span(e);
                (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
                setDrag({ ref: e.ref, mode: handle ?? 'move', x0: ev.clientX, start: s.start, end: s.end, dx: 0 });
              }}
              onPointerMove={(ev) => drag?.ref === e.ref && setDrag({ ...drag, dx: ev.clientX - drag.x0 })}
              onPointerUp={() => {
                if (drag?.ref !== e.ref) return;
                const s = span(e);
                setDrag(null);
                if (Math.abs(drag.dx) < 4) onOpen(e.ref);
                else if (s.start !== dn(e.start) || !e.end || s.end !== dn(e.end) || e.startFrom !== 'set' || e.endFrom !== 'set') save(e.ref, s.start, s.end);
              }}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={(ev) => ev.key === 'Enter' && onOpen(e.ref)}
            >
              <span className="fill" style={{ width: `${pct}%` }} />
              <span className="handle start" data-handle="start" />
              <span className="handle end" data-handle="end" />
            </button>
            {drag?.ref === e.ref ? (
              <span className="rm-tag dates" style={{ left: x(start) + w + 8 }}>
                {fmt(iso(start))} – {fmtY(iso(end))}
              </span>
            ) : (
              <span className={`rm-tag ${e.health}`} style={{ left: x(start) + w + 8 }}>
                {e.health !== 'on_track' && e.health !== 'done' && <b>{HEALTH[e.health]}</b>}
                <span>
                  {pct}% done{e.openBugs ? ` · ${e.openBugs} open bug${e.openBugs === 1 ? '' : 's'}` : ''}
                </span>
              </span>
            )}
          </>
        );
        break;
      }
      case 'child': {
        const c = r.c;
        cls = 'rm-child';
        left = (
          <button className="rm-name child" onClick={() => onOpen(c.ref)} title={`${c.ref} ${c.title}`}>
            <span className={`type-badge ${c.type}`}><Icon name={c.type} /></span>
            <span className="mono">{c.ref}</span> <span className="title">{c.title}</span>
            <span className={`sum-lozenge ${CATEGORY[c.status]}`}>{c.state ?? CATEGORY_LABEL[CATEGORY[c.status]]}</span>
          </button>
        );
        track =
          c.start && c.end ? (
            <button
              className={`rm-child-bar ${CATEGORY[c.status]}`}
              style={{ left: x(c.start), width: Math.max((dn(c.end) - dn(c.start) + 1) * ppd, 6) }}
              title={`${c.ref} ${c.title}\n${fmtY(c.start)} to ${fmtY(c.end)} (${c.from === 'sprint' ? `from ${c.sprint}` : 'its own dates'})${c.assignee ? `\n${c.assignee}` : ''}`}
              onClick={() => onOpen(c.ref)}
            />
          ) : (
            <span className="rm-unplanned meta" style={{ left: x(span(r.e).start) }}>Not in a sprint or scheduled</span>
          );
        break;
      }
      case 'child-note':
        cls = 'rm-child';
        left = <span className="meta indent">{r.text}</span>;
        break;
      case 'create-child':
        cls = 'rm-child';
        left = createRow(r.p.key, `child:${r.e.ref}`, tr('Create child item'), r.e.ref, true);
        break;
      case 'create-epic':
        cls = 'rm-create-row';
        left = createRow(r.p.key, `epic:${r.p.key}`, tr(portfolio ? `Create epic in ${r.p.key}` : 'Create epic'));
        break;
      case 'note':
        left = <span className="meta">{r.text}</span>;
        break;
    }
    return (
      <div key={i} className={`rm-row ${cls}`} style={{ height: h }}>
        <div className="rm-left">{left}</div>
        <div className="rm-track" style={{ width: trackW }}>
          {track}
        </div>
      </div>
    );
  };

  return (
    <div className="roadmap rm">
      <div className="rm-toolbar">
        <label className="rm-search">
          <Icon name="search" />
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search epics" aria-label="Search epics" />
        </label>
        {projects.length > 1 && (
          <div className="chips" role="group" aria-label="Projects on the roadmap">
            {projects.map((p) => (
              <button key={p.key} className={`chip ${keys.includes(p.key) ? 'on' : ''}`} onClick={() => toggleProject(p.key)} aria-pressed={keys.includes(p.key)}>
                {keys.includes(p.key) && <Icon name="check" />} {p.key}
              </button>
            ))}
          </div>
        )}
        <select value={category} onChange={(e) => setCategory(e.target.value as '' | Category)} aria-label="Status category">
          <option value="">All statuses</option>
          <option value="todo">To do</option>
          <option value="progress">In progress</option>
          <option value="done">Done</option>
        </select>
        <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Assignee">
          <option value="">Any assignee</option>
          {owners.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
          <option value="-">Unassigned</option>
        </select>
        <select value={completed} onChange={(e) => setCompleted(e.target.value as RoadmapCompleted)} aria-label="Done epics">
          {COMPLETED.map((c) => (
            <option key={c.id} value={c.id}>{c.label}</option>
          ))}
        </select>
        <label className="meta rm-check">
          <input type="checkbox" checked={showLinks} onChange={(e) => setShowLinks(e.target.checked)} /> Dependencies
        </label>
        <span className="spacer" />
        <div className="health-sum">
          {(['late', 'at_risk', 'on_track', 'unscheduled', 'done'] as const).map((h) =>
            counts[h] ? (
              <span key={h} className={`health ${h}`}>
                <i /> {counts[h]} {HEALTH[h].toLowerCase()}
              </span>
            ) : null,
          )}
        </div>
      </div>

      {notice && (
        <p className="rm-notice" role="status">
          {notice} <button className="link" onClick={() => setNotice('')}>Dismiss</button>
        </p>
      )}

      <div className="rm-frame">
        <div className="rm-scroll" ref={scroller}>
          <div className="rm-canvas" style={{ width: LEFT + trackW }}>
            <div className="rm-head">
              <div className="rm-left rm-corner">{portfolio ? `${data.projects.length} projects` : 'Work'}</div>
              <div className="rm-scale" style={{ width: trackW }}>
                <div className="rm-tier upper">
                  {upper.map((u) => (
                    <span key={u.start} style={{ left: x(u.start), width: (u.end - u.start) * ppd }}>
                      <em>{upperLabel(u)}</em>
                    </span>
                  ))}
                </div>
                <div className="rm-tier lower">
                  {lower.map((u) => (
                    <span key={u.start} className={dn(data.today) >= u.start && dn(data.today) < u.end ? 'now' : ''} style={{ left: x(u.start), width: (u.end - u.start) * ppd }}>
                      {u.label}
                    </span>
                  ))}
                </div>
                <i className="rm-today-flag" style={{ left: todayX }} title={`Today, ${fmtY(data.today)}`} />
              </div>
            </div>

            <div className="rm-body" style={{ height: bodyH }}>
              <div className="rm-grid" style={{ left: LEFT, width: trackW }} aria-hidden="true">
                {lower.map((u) => (
                  <i key={u.start} style={{ left: x(u.start) }} />
                ))}
                <b className="rm-today" style={{ left: todayX }} />
              </div>
              {rows.map(renderRow)}
              {arrows.length > 0 && (
                <svg className="rm-links" style={{ left: LEFT }} width={trackW} height={bodyH} aria-hidden="true">
                  <defs>
                    <marker id="rm-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                      <path d="M0,0 L8,4 L0,8 z" fill="#6b778c" />
                    </marker>
                    <marker id="rm-arrow-late" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                      <path d="M0,0 L8,4 L0,8 z" fill="#d0362f" />
                    </marker>
                  </defs>
                  {arrows.map((a) => {
                    const bend = Math.max(24, Math.abs(a.x2 - a.x1) / 3);
                    return (
                      <path
                        key={a.key}
                        className={a.late ? 'late' : ''}
                        d={`M${a.x1 + 2},${a.y1} C${a.x1 + bend},${a.y1} ${a.x2 - bend},${a.y2} ${a.x2 - 3},${a.y2}`}
                        markerEnd={`url(#${a.late ? 'rm-arrow-late' : 'rm-arrow'})`}
                      >
                        <title>{`${a.from} blocks ${a.to}${a.late ? `, but ${a.from} ends after ${a.to} starts` : ''}`}</title>
                      </path>
                    );
                  })}
                </svg>
              )}
            </div>
          </div>
        </div>
        <div className="rm-zoom" role="group" aria-label="Timeline scale">
          <button className="rm-today-btn" onClick={scrollToToday}>Today</button>
          {(['weeks', 'months', 'quarters'] as const).map((z) => (
            <button key={z} className={zoom === z ? 'on' : ''} aria-pressed={zoom === z} onClick={() => setZoom(z)}>
              {z[0].toUpperCase() + z.slice(1)}
            </button>
          ))}
        </div>
      </div>

      <div className="meta rm-foot">
        {hidden > 0 && (
          <span className="rm-hidden">
            {hidden} done epic{hidden === 1 ? ' is' : 's are'} hidden.{' '}
            <button className="link" onClick={() => setCompleted('all')}>Show them</button>
          </span>
        )}
        <span>
          Drag a bar to move an epic, or drag its ends to change its start and due dates. Striped bars borrow their dates from the epic's
          release and its stories' sprints until you set them. Arrows show which epic blocks which; red means the order doesn't fit.
        </span>
      </div>
    </div>
  );
}

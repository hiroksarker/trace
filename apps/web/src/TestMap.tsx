import './testmap.css';
import { type PointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Api, RunDetail, RunMap, RunMapMove } from './api';
import { tr } from './i18n';
import { Icon } from './icons';
import { curve, layout, NODE } from './mapLayout';

/** The map of a browser run, read every second while it runs. Null for a run that opened no page. */
export function useRunMap(api: Api, run: RunDetail): RunMap | null {
  const [map, setMap] = useState<RunMap | null>(null);
  const over = !!run.completed_at;
  useEffect(() => {
    let gone = false;
    let timer = 0;
    // The results are there without it, so when it can't be read the page is as it was.
    const read = () => api.runMap(run.ref).then((m) => {
      if (gone) return;
      setMap(m);
      if (!m.finished) timer = window.setTimeout(read, 1000);
    }, () => {
      if (!gone && !over) timer = window.setTimeout(read, 5000);
    });
    void read();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [api, run.ref, over]);
  return map && map.tests.some((t) => t.web) && (!map.finished || map.pages.length) ? map : null;
}

export const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

const count = (pages: number) => (pages === 1 ? tr('1 page') : tr(`${pages} pages`));

/** What a test just did, in words. */
export function said(m: RunMapMove): string {
  const what = m.target ?? '';
  switch (m.kind) {
    case 'open': return tr(`Opens ${m.path}`);
    case 'arrive': return tr(`Arrives at ${m.path}`);
    case 'click': return tr(`Clicks “${what}”`);
    case 'fill': return tr(`Types in “${what}”`);
    case 'select': return tr(`Picks from “${what}”`);
    case 'check': return tr(`Ticks “${what}”`);
    case 'press': return tr(`Presses ${what}`);
    case 'hover': return tr(`Points at “${what}”`);
    case 'upload': return tr(`Uploads to “${what}”`);
    case 'see': return tr(`Sees “${what}”`);
    case 'stop': return what;
  }
}

export function Picture({ load, id, alt }: { load: (id: string) => Promise<string>; id: string | null; alt: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!id) return;
    let gone = false;
    let made = '';
    load(id).then((u) => (gone ? URL.revokeObjectURL(u) : setUrl((made = u))), () => {});
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [load, id]);
  return url ? <img src={url} alt={alt} draggable={false} /> : null;
}

const STATE: Record<string, { icon: string; label: string }> = {
  waiting: { icon: 'clock', label: tr('Waiting for a runner') }, running: { icon: 'play', label: tr('Running') },
  passed: { icon: 'check', label: tr('Passed') }, failed: { icon: 'close', label: tr('Failed') }, blocked: { icon: 'warn', label: tr('Blocked') }, skipped: { icon: 'arrow', label: tr('Skipped') },
};
/** How many steps a test in someone's code has is known only when it is over. */
export const stepOf = (t: RunMap['tests'][number]) => (t.tool ? tr(`Step ${t.now?.step}`) : tr(`Step ${t.now?.step} of ${t.steps}`));
export const stateOf = (status: string) => STATE[status] ?? { icon: 'open', label: status };

interface View { x: number; y: number; k: number }
const inside = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
/** A mark lies on the picture; what is further down the page shows at its lower edge. */
const place = ([x, y, w, h]: number[]) => {
  const left = inside(x, 0, 0.99);
  const top = inside(y, 0, 0.97);
  return { left, top, width: inside(w, 0.01, 1 - left), height: inside(h, 0.015, 1 - top), below: y > 0.98 };
};

/** How far the run is: the counts, a bar and the time. */
export function Progress({ map }: { map: RunMap }) {
  // Tells the time between two answers.
  const [clocked, setClocked] = useState(map.tookMs);
  useEffect(() => {
    const since = Date.now();
    setClocked(map.tookMs);
    if (map.finished || !map.tookMs) return;
    const t = setInterval(() => setClocked(map.tookMs + Date.now() - since), 500);
    return () => clearInterval(t);
  }, [map]);

  const running = map.tests.filter((t) => t.status === 'running');
  const done = map.tests.filter((t) => t.status !== 'waiting' && t.status !== 'running');
  const failed = done.filter((t) => t.status === 'failed').length;
  const waiting = map.tests.length - done.length - running.length;
  const share = (n: number) => `${(n / map.tests.length) * 100}%`;
  return (
    <div className="map-progress">
      <b>{map.finished ? 'Finished' : running.length ? 'Running' : 'Waiting for a runner'}</b>
      <span className="meta">{[running.length && tr(`${running.length} in progress`), waiting && tr(`${waiting} waiting`), failed && tr(`${failed} failed`)].filter(Boolean).join(' · ')}</span>
      <span className="map-bar">
        <i className="passed" style={{ width: share(done.length - failed) }} /><i className="failed" style={{ width: share(failed) }} /><i className="running" style={{ width: share(running.length) }} />
      </span>
      <b className="map-count">{done.length}/{map.tests.length}</b>
      <span className="meta map-clock">{clock(clocked)}</span>
    </div>
  );
}

/** Which pages a run's tests go to, the ways between them, and where each test is now. */
export function TestMap({ api, map, onPick }: { api: Api; map: RunMap; onPick: (caseRef: string) => void }) {
  const [view, setView] = useState<View>({ x: 40, y: 60, k: 0.7 });
  const [follow, setFollow] = useState(true);
  const [traced, setTraced] = useState('');
  const [tip, setTip] = useState<{ x: number; y: number; text: string; tests: number } | null>(null);
  const [only, setOnly] = useState('');
  const [large, setLarge] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const board = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; from: View; moved: boolean } | null>(null);
  const placed = useMemo(() => layout(map), [map]);

  useLayoutEffect(() => {
    const el = board.current!;
    const seen = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  const running = map.tests.filter((t) => t.status === 'running');
  const now = running.find((t) => t.now)?.now ?? null;
  const spots = [...placed.values()];
  const right = Math.max(0, ...spots.map((p) => p.x)) + NODE.width;
  const bottom = Math.max(0, ...spots.map((p) => p.y)) + NODE.height;
  const all = useCallback((): View => {
    const [w, h] = [right + 130, bottom + 110];
    const k = inside(Math.min(size.width / w, size.height / h), 0.2, 1);
    return { k, x: (size.width - w * k) / 2 + 90 * k, y: (size.height - h * k) / 2 + 50 * k };
  }, [right, bottom, size]);
  const centre = (path: string, k: number): View => {
    const p = placed.get(path)!;
    return { k, x: size.width / 2 - (p.x + NODE.width / 2) * k, y: size.height / 2 - (p.y + NODE.height / 2) * k };
  };
  const nowAt = now?.path ?? '';
  useEffect(() => {
    if (!follow || !size.width) return;
    const whole = all();
    // A map too big to read in one piece stays with the test that runs.
    setView(whole.k < 0.45 && placed.has(nowAt) ? centre(nowAt, 0.7) : whole);
  }, [follow, all, nowAt]);

  const zoom = (by: number, cx = size.width / 2, cy = size.height / 2) => {
    setFollow(false);
    setView((v) => {
      const k = inside(v.k * by, 0.15, 3);
      return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k };
    });
  };
  // React listens to the wheel passively, which can't keep the page from scrolling.
  useEffect(() => {
    const el = board.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && !large) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoom(Math.exp(-e.deltaY / (e.ctrlKey ? 100 : 400)), e.clientX - r.x, e.clientY - r.y);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });
  useEffect(() => {
    if (!large) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setLarge(false);
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [large]);

  const down = (e: PointerEvent) => {
    if (e.button === 0) drag.current = { x: e.clientX, y: e.clientY, from: view, moved: false };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    if (!d.moved) board.current!.setPointerCapture(e.pointerId);
    d.moved = true;
    setFollow(false);
    setTip(null);
    setView({ ...d.from, x: d.from.x + e.clientX - d.x, y: d.from.y + e.clientY - d.y });
  };
  const up = () => void (drag.current = null);

  const status = new Map(map.tests.map((t) => [t.caseRef, t.status]));
  const on = (tests: string[]) => !traced || tests.includes(traced);
  const failedLine = (tests: string[]) => tests.some((t) => status.get(t) === 'failed');
  const listed = map.tests.filter((t) => !only || t.status === only);
  const folders = [...new Set(listed.map((t) => t.feature))];

  return (
    <section className={`test-map ${large ? 'large' : ''}`} aria-label="Test map">
      <Progress map={map} />
      <div className="map-body">
        <div className={`map-board ${drag.current?.moved ? 'dragging' : ''}`} ref={board} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          style={{ backgroundSize: `${28 * view.k}px ${28 * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px` }}>
          <div className={`map-layer ${drag.current ? '' : 'glide'}`} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, ['--back' as string]: 1 / view.k }}>
            <svg className="map-lines" width={1} height={1} aria-hidden="true">
              {map.lines.map((l) => (
                <path key={`${l.from} ${l.to}`} className={`${on(l.tests) ? '' : 'dim'} ${traced && on(l.tests) ? 'traced' : ''} ${failedLine(l.tests) ? 'failed' : ''}`} d={curve(placed.get(l.from)!, placed.get(l.to)!)} strokeWidth={Math.min(5, 1.5 + l.tests.length / 2)} />
              ))}
              {map.starts.map((s) => {
                const p = placed.get(s.path)!;
                return <path key={s.path} className={on(s.tests) ? '' : 'dim'} d={`M${p.x - 40} ${p.y + 40}H${p.x}`} strokeWidth={1.5} />;
              })}
            </svg>
            {map.starts.map((s) => {
              const p = placed.get(s.path)!;
              return <span key={s.path} className={`map-start ${on(s.tests) ? '' : 'dim'}`} style={{ left: p.x - 86, top: p.y + 18 }}>Start · {s.tests.length}</span>;
            })}
            {map.pages.map((p) => {
              const spot = placed.get(p.path)!;
              const here = running.filter((t) => t.now?.path === p.path);
              return (
                <div key={p.path} className={`map-page ${on(p.tests) ? '' : 'dim'} ${p.failed.length ? 'failed' : ''} ${here.length ? 'live' : ''}`} style={{ left: spot.x, top: spot.y, zIndex: here.length ? 2 : 1 }}>
                  <span className="map-path" title={p.path}><bdi>{p.path}</bdi></span>
                  <button className="map-screen" aria-label={tr(`Zoom to ${p.path}`)} onClick={(e) => {
                    // A drag that ends here is not a click. A key press has no detail.
                    if (e.detail && drag.current?.moved) return;
                    setFollow(false);
                    setView(centre(p.path, Math.min(2.4, (size.width / NODE.width) * 0.8, (size.height / NODE.height) * 0.75)));
                  }}>
                    <Picture load={api.pagePicture} id={p.picture} alt="" />
                  </button>
                  {p.marks.filter((m) => on(m.tests)).map((m, i) => {
                    const b = place(m.box);
                    return (
                      <i key={i} className={`map-mark ${m.kind}`} style={{ left: `${b.left * 100}%`, top: `${b.top * NODE.height}px`, width: `${b.width * 100}%`, height: `${b.height * NODE.height}px` }}
                        onPointerEnter={(e) => {
                          const r = board.current!.getBoundingClientRect();
                          setTip({ x: e.clientX - r.x, y: e.clientY - r.y, text: `${said({ ...m, step: 0, path: p.path })}${b.below ? ` (${tr('further down the page')})` : ''}`, tests: m.tests.length });
                        }} onPointerLeave={() => setTip(null)} />
                    );
                  })}
                  {here.map((t, i) => {
                    const b = t.now!.box ? place(t.now!.box) : { left: 0, top: 0, width: 1, height: 1 };
                    return (
                      <span key={t.caseRef} className="map-now" style={{ left: `${(b.left + b.width / 2) * 100}%`, top: (b.top + b.height / 2) * NODE.height + i * 26 }}>
                        <i /><b>{t.title}</b>
                      </span>
                    );
                  })}
                  <span className="map-facts">
                    {p.failed.length > 0 && <b>{p.failed.length} failed here</b>}
                    <span>{p.tests.length} {p.tests.length === 1 ? 'test' : 'tests'}</span>
                    <span>{p.touches} {p.touches === 1 ? 'action' : 'actions'}</span>
                  </span>
                </div>
              );
            })}
          </div>
          {!map.pages.length && <p className="map-empty meta">The pages show here as soon as a runner opens the first one.</p>}
          {tip && <div className="map-tip" style={{ left: inside(tip.x + 12, 0, Math.max(0, size.width - 230)), top: tip.y + 14 }}>{tip.text}<span>{tip.tests} {tip.tests === 1 ? 'test' : 'tests'}</span></div>}
          <div className="map-tools" onPointerDown={(e) => e.stopPropagation()}>
            <button aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1.3)}><Icon name="plus" /></button>
            <button aria-label="Zoom out" title="Zoom out" onClick={() => zoom(1 / 1.3)}><Icon name="minus" /></button>
            <button aria-label={large ? 'Close full screen' : 'Full screen'} title={large ? 'Close full screen' : 'Full screen'} onClick={() => (setLarge(!large), setFollow(true))}><Icon name={large ? 'close' : 'expand'} /></button>
            {!follow && <button className="map-follow" onClick={() => setFollow(true)}><Icon name="eye" /> {map.finished ? 'Show all' : 'Follow the run'}</button>}
          </div>
          {!map.finished && running.length > 0 && (
            <div className="map-says"><i /><b>{running[0].title}</b> <span>{running[0].now ? said(running[0].now) : 'Opening a browser'}</span></div>
          )}
        </div>
        <div className="map-tests">
          <div className="map-head">
            <h4>Tests</h4>
            <select aria-label="Which tests to list" value={only} onChange={(e) => setOnly(e.target.value)}>
              <option value="">All</option>
              {[...new Set(map.tests.map((t) => t.status).concat(only || []))].map((s) => <option key={s} value={s}>{stateOf(s).label}</option>)}
            </select>
          </div>
          <div className="map-list">
            {folders.map((f) => (
              <div key={f}>
                {f && <p className="map-folder">{f}</p>}
                {listed.filter((t) => t.feature === f).map((t) => (
                  <button key={t.caseRef} className={`map-test ${t.status}`} onClick={() => (setLarge(false), onPick(t.caseRef))} title={t.title}
                    onPointerEnter={() => t.route.length && setTraced(t.caseRef)} onPointerLeave={() => setTraced('')} onFocus={() => t.route.length && setTraced(t.caseRef)} onBlur={() => setTraced('')}>
                    <span className="map-thumb"><Picture load={api.shot} id={t.shot} alt="" /><i title={stateOf(t.status).label}><Icon name={stateOf(t.status).icon} /></i></span>
                    <span className="map-name">
                      <span>{t.title}</span>
                      <span className="meta">
                        {t.status === 'running' ? (t.now ? `${stepOf(t)} · ${said(t.now)}` : tr('Opening a browser'))
                          : t.status === 'waiting' ? stateOf('waiting').label
                          : `${stateOf(t.status).label}${t.route.length ? ` · ${count(new Set(t.route).size)}` : t.web ? '' : ` · ${tr('API test')}`}${t.why ? ` · ${t.why}` : ''}`}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            ))}
            {!listed.length && <p className="meta map-folder">No such tests now.</p>}
          </div>
          <p className="meta map-hint">Point at a test to see its path. Choose it to open its result.</p>
        </div>
      </div>
    </section>
  );
}

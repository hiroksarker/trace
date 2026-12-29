import './explore.css';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Api, Exploration, ExplorationDraft, ExploredPage, PageMark, PageSection } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { inside, useBoard } from '../mapBoard';
import { curve, layout, NODE } from '../mapLayout';
import { Picture } from '../TestMap';

const PART: Record<PageSection['kind'], string> = {
  top: tr('Top bar'), menu: tr('Menu'), side: tr('Side panel'), footer: tr('Footer'), form: tr('Form'), search: tr('Search'), dialog: tr('Pop-up'), table: tr('Table'), list: tr('List'), content: tr('Section'),
};
const KIND: Record<ExplorationDraft['kind'], string> = { works: tr('Does its job'), refused: tr('Turns down bad input'), moves: tr('Leads on'), looks: tr('Looks right'), flow: tr('Flow') };
const WEIGHT = { 1: tr('Must'), 2: tr('Should'), 3: tr('Could') } as const;
const nameOf = (s: PageSection) => s.name || PART[s.kind];
const s = (n: number) => (n === 1 ? '' : 's');

/** What a person can do with the drafts, handed to every place that shows one. */
export interface Choice {
  picked: Set<string>;
  pick: (ids: string[], on: boolean) => void;
  canWrite: boolean;
  answer: (id: string, sees: string) => Promise<void>;
}

/** Where something lies on the picture of a whole page, in percent. */
const at = (box: number[], size: number[]) => {
  const [w, h] = size;
  const left = inside(box[0] / w, 0, 0.99);
  const top = inside(box[1] / h, 0, 0.99);
  return { left: `${left * 100}%`, top: `${top * 100}%`, width: `${inside(box[2] / w, 0.01, 1 - left) * 100}%`, height: `${inside(box[3] / h, 0.004, 1 - top) * 100}%` };
};

/** The picture of a whole page, or the part of it from `down` pixels, with things marked on it. */
function Shot({ api, page, down = 0, children }: { api: Api; page: ExploredPage; down?: number; children?: ReactNode }) {
  return (
    <div className="site-whole" style={{ aspectRatio: `${page.size[0]} / ${page.size[1]}`, transform: down ? `translateY(${(-down / page.size[1]) * 100}%)` : undefined }}>
      <Picture load={api.explorationPicture} id={page.picture} alt="" />
      {children}
    </div>
  );
}

/** Every page a runner found, the links that led to it, and the parts of each. It grows while the runner walks. */
export function SiteMap({ api, x, open, onOpen, traced }: { api: Api; x: Exploration; open: string; onOpen: (path: string) => void; traced: string[] }) {
  const [large, setLarge] = useState(false);
  const walking = x.status === 'running';
  const placed = useMemo(() => {
    const known = new Set(x.pages.map((p) => p.path));
    const lines = x.pages.flatMap((p) => (p.from && known.has(p.from) ? [{ from: p.from, to: p.path, tests: [], times: 1 }] : []));
    return layout({ pages: x.pages as never, lines: lines as never, starts: x.pages.filter((p) => !p.from || !known.has(p.from)).map((p) => ({ path: p.path, tests: [] })) }, 3);
  }, [x.pages]);
  const last = x.pages.at(-1);
  const { setView, setFollow, follow, size, zoom, centre, dragged, look, layer } = useBoard(placed, walking ? last?.path ?? '' : open, large);
  useEffect(() => {
    if (!open) setFollow(true);
  }, [open, setFollow]);
  const waiting = x.drafts.filter((d) => d.status === 'waiting');
  const parts = x.pages.reduce((n, p) => n + p.sections.filter((q) => !q.sameAs).length, 0);
  const asks = waiting.filter((d) => !d.ready && !d.had).length;
  const covered = (p: ExploredPage, i: number) => x.drafts.some((d) => d.page === p.path && d.section === i && (d.status === 'accepted' || d.had));
  const on = (path: string) => !traced.length || traced.includes(path);
  return (
    <section className={`test-map site-map ${large ? 'large' : ''}`} aria-label={tr('Site map')}>
      <div className="map-progress" role="status">
        {walking ? <><span className="auto-spin" /><b>Walking through your app</b><span className="meta">{tr(`${x.pages.length} page${s(x.pages.length)} so far`)}</span></> : (
          <>
            <span><b>{x.pages.length}</b> page{s(x.pages.length)}</span>
            <span><b>{parts}</b> part{s(parts)}</span>
            <span><b>{x.drafts.length}</b> possible test{s(x.drafts.length)}</span>
            {asks > 0 && <span className="site-asks"><b>{asks}</b> need an answer from you</span>}
            {x.pagesLeft > 0 && <span className="meta">{tr(`At least ${x.pagesLeft} more page${s(x.pagesLeft)} not opened. Explore again with a higher limit to see them.`)}</span>}
          </>
        )}
      </div>
      <div className="map-body">
        <div {...look}>
          <div {...layer}>
            <svg className="map-lines" width={1} height={1} aria-hidden="true">
              {x.pages.map((p) => p.from && placed.has(p.from) && (
                <path key={p.path} className={`${on(p.path) && on(p.from) ? '' : 'dim'} ${traced.length && on(p.path) && on(p.from) ? 'traced' : ''}`} d={curve(placed.get(p.from)!, placed.get(p.path)!)} strokeWidth={2} />
              ))}
            </svg>
            {x.pages.map((p) => {
              const spot = placed.get(p.path)!;
              const mine = waiting.filter((d) => d.page === p.path).length;
              return (
                <div key={p.path} className={`map-page ${on(p.path) ? '' : 'dim'} ${walking ? (p === last ? 'live' : '') : p.path === open ? 'live' : ''}`} style={{ left: spot.x, top: spot.y }}>
                  <span className="map-path" title={p.path}><bdi>{p.path}</bdi></span>
                  <button className="map-screen" aria-label={tr(`Open ${p.path}`)} onClick={(e) => {
                    if (e.detail && dragged()) return;
                    onOpen(p.path);
                    setLarge(false);
                  }}>
                    {p.size.length === 2 && <Shot api={api} page={p}>{p.sections.map((q, i) => q.box.length > 0 && !q.sameAs && <i key={i} className={`site-part ${covered(p, i) ? 'done' : ''}`} style={at(q.box, p.size)} />)}</Shot>}
                  </button>
                  <span className="map-facts">
                    <span>{p.sections.length} part{s(p.sections.length)}</span>
                    {!walking && <span>{mine} test{s(mine)}</span>}
                  </span>
                </div>
              );
            })}
          </div>
          {!x.pages.length && <p className="map-empty meta">The pages show here one by one, as soon as the runner opens them.</p>}
          <div className="map-tools" onPointerDown={(e) => e.stopPropagation()}>
            <button aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1.3)}><Icon name="plus" /></button>
            <button aria-label="Zoom out" title="Zoom out" onClick={() => zoom(1 / 1.3)}><Icon name="minus" /></button>
            <button aria-label={large ? 'Close full screen' : 'Full screen'} title={large ? 'Close full screen' : 'Full screen'} onClick={() => (setLarge(!large), setFollow(true))}><Icon name={large ? 'close' : 'expand'} /></button>
            {!follow && <button className="map-follow" onClick={() => setFollow(true)}><Icon name="eye" /> Show all</button>}
          </div>
          {walking && last && <div className="map-says"><i /><b>{last.path}</b> <span>{last.sections.length ? last.sections.map(nameOf).join(', ') : last.name}</span></div>}
        </div>
        <div className="map-tests">
          <div className="map-head"><h4>Pages</h4></div>
          <div className="map-list">
            {x.pages.map((p) => (
              <button key={p.path} className={`map-test ${!walking && p.path === open ? 'site-open' : ''}`} aria-current={!walking && p.path === open} onClick={() => {
                onOpen(p.path);
                setFollow(false);
                setView(centre(p.path, Math.min(1.4, (size.width / NODE.width) * 0.8, (size.height / NODE.height) * 0.7)));
              }}>
                <span className="map-name"><span>{p.name}</span><span className="meta mono">{p.path}</span></span>
              </button>
            ))}
          </div>
          <p className="meta map-hint">{walking ? 'It opens pages only. No button is pressed and no form is sent.' : 'Each outline is a part of the page. A green one has a test.'}</p>
        </div>
      </div>
    </section>
  );
}

/** What a page should show at the end of a test: only a person knows, because the runner pressed nothing. */
function Answer({ d, choice }: { d: ExplorationDraft; choice: Choice }) {
  const [sees, setSees] = useState('');
  const [busy, setBusy] = useState(false);
  if (!choice.canWrite) return <p className="site-ask">It still needs someone to say what the page should show at the end.</p>;
  return (
    <form
      className="site-ask"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        void choice.answer(d.id, sees).finally(() => setBusy(false));
      }}
    >
      <label>
        What should the page show then?
        <input value={sees} required maxLength={200} placeholder={tr('Such as Order placed')} onChange={(e) => setSees(e.target.value)} />
      </label>
      <button disabled={busy || !sees.trim()}>Save</button>
    </form>
  );
}

const Steps = ({ d }: { d: ExplorationDraft }) => <ol>{d.steps.map((q, i) => <li key={i}>{q.action}{q.expected && <span className="meta">{q.expected}</span>}</li>)}</ol>;

/** The state of a draft that can no longer be picked, or the box to pick it. */
function Pick({ d, choice }: { d: ExplorationDraft; choice: Choice }) {
  if (d.status === 'accepted' || d.had) return <span className="site-kept" title={tr(d.status === 'accepted' ? 'Added' : 'A test case has this title already')}><Icon name="check" /></span>;
  return choice.canWrite ? <input type="checkbox" aria-label={d.title} checked={choice.picked.has(d.id)} onChange={(e) => choice.pick([d.id], e.target.checked)} /> : <span />;
}

function Facts({ d }: { d: ExplorationDraft }) {
  const ref = d.caseRef ?? d.had;
  return (
    <span className="site-facts">
      {ref ? <span className="mono">{ref}</span> : (
        <>
          <span className={`site-weight w${d.priority}`}>{WEIGHT[d.priority]}</span>
          {!d.ready && <span className="site-asks">Needs an answer</span>}
        </>
      )}
    </span>
  );
}

function Row({ d, choice, open, onOpen, onPoint }: { d: ExplorationDraft; choice: Choice; open: boolean; onOpen: () => void; onPoint: (d: ExplorationDraft | null) => void }) {
  return (
    <li className={d.status === 'accepted' || d.had ? 'kept' : ''} onPointerEnter={() => onPoint(d)} onPointerLeave={() => onPoint(null)}>
      <Pick d={d} choice={choice} />
      <div>
        <button className="explore-title" aria-expanded={open} onClick={onOpen}><span>{d.title}</span></button>
        {open && (
          <>
            <p className="meta">{KIND[d.kind]}. {d.why}</p>
            <Steps d={d} />
            {!d.ready && d.status === 'waiting' && <Answer d={d} choice={choice} />}
          </>
        )}
      </div>
      <Facts d={d} />
    </li>
  );
}

const count = (n: number, one: string, many: string) => (n ? [`${n} ${tr(n === 1 ? one : many)}`] : []);

/** One page: its picture with each part numbered, and beside it the tests that are possible in each. */
export function PageParts({ api, page, drafts, choice, onOpen }: { api: Api; page: ExploredPage; drafts: ExplorationDraft[]; choice: Choice; onOpen: (path: string) => void }) {
  const [open, setOpen] = useState('');
  const [pointed, setPointed] = useState<ExplorationDraft | null>(null);
  const [part, setPart] = useState<number | null>(null);
  const shown = pointed ?? drafts.find((d) => d.id === open) ?? null;
  const marks = shown?.route.find((r) => r.path === page.path)?.marks ?? [];
  const lit = part ?? shown?.section ?? null;
  const list = (mine: ExplorationDraft[]) => mine.length > 0 && (
    <ul className="explore-drafts site-tests">
      {mine.map((d) => <Row key={d.id} d={d} choice={choice} open={open === d.id} onOpen={() => setOpen(open === d.id ? '' : d.id)} onPoint={setPointed} />)}
    </ul>
  );
  const all = (mine: ExplorationDraft[], label: string) => {
    const ids = mine.filter((d) => d.status === 'waiting' && !d.had).map((d) => d.id);
    if (!choice.canWrite || !ids.length) return null;
    const n = ids.filter((id) => choice.picked.has(id)).length;
    return <input type="checkbox" aria-label={label} checked={n === ids.length} ref={(e) => void (e && (e.indeterminate = n > 0 && n < ids.length))} onChange={() => choice.pick(ids, n < ids.length)} />;
  };
  const whole = drafts.filter((d) => d.section === null);
  const pictured = page.picture && page.size.length === 2;
  return (
    <section className={`tile site-page ${pictured ? '' : 'plain'}`} aria-label={page.path}>
      {pictured && (
        <div className="site-picture">
          <Shot api={api} page={page}>
            {page.sections.map((q, i) => q.box.length > 0 && (
              <button key={i} className={`site-part ${lit === i ? 'lit' : ''} ${lit !== null && lit !== i ? 'faint' : ''}`} style={at(q.box, page.size)} aria-label={tr(`Tests in ${nameOf(q)}`)}
                onPointerEnter={() => setPart(i)} onPointerLeave={() => setPart(null)} onClick={() => document.getElementById(`part-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
                <b style={{ right: 4 + (i % 3) * 24 }}>{i + 1}</b>
              </button>
            ))}
            {marks.map((m, i) => <i key={i} className={`map-mark ${m.do}`} style={at(m.box, page.size)} />)}
          </Shot>
        </div>
      )}
      <div className="site-parts">
        <div className="site-head">
          <h3>{page.name}</h3>
          <span className="meta mono">{page.path}</span>
        </div>
        {whole.length > 0 && (
          <div className="site-group">
            <div className="site-group-head">{all(whole, tr('All tests of the whole page'))}<b>The whole page</b></div>
            {list(whole)}
          </div>
        )}
        {page.sections.map((q, i) => {
          const mine = drafts.filter((d) => d.section === i);
          const has = (kind: string) => q.things.filter((t) => t.kind === kind).length;
          const about = [...count(q.rows ?? 0, 'row', 'rows'), ...count(has('field'), 'field', 'fields'), ...count(has('button'), 'button', 'buttons'), ...count(has('link'), 'link', 'links')].join(' · ');
          return (
            <div key={i} id={`part-${i}`} className={`site-group ${lit === i ? 'lit' : ''}`} onPointerEnter={() => setPart(i)} onPointerLeave={() => setPart(null)}>
              <div className="site-group-head">
                {all(mine, tr(`All tests in ${nameOf(q)}`))}
                <i className="site-number">{i + 1}</i><b>{nameOf(q)}</b>
                <span className="meta">{[q.name ? PART[q.kind] : '', about].filter(Boolean).join(' · ')}</span>
              </div>
              {q.sameAs ? <p className="meta site-same">The same as on <button className="link" onClick={() => onOpen(q.sameAs!)}>{q.sameAs}</button>, so it is tested there.</p>
                : !mine.length && <p className="meta site-same">Its links are tested where they are first seen.</p>}
              {list(mine)}
            </div>
          );
        })}
      </div>
    </section>
  );
}

const VERB = { click: tr('Click'), fill: tr('Fill in'), see: tr('See') };

/** Height of a frame for its width, as in explore.css. */
const FRAME = 5 / 8;

/** One page of a flow, scrolled to where the test does something. */
function Stop({ api, page, path, marks }: { api: Api; page?: ExploredPage; path: string; marks: PageMark[] }) {
  const pictured = page?.picture && page.size.length === 2;
  const acts = marks.filter((m) => m.do !== 'see');
  const tall = pictured ? page.size[0] * FRAME : 0;
  const down = pictured && acts.length && acts[0].box[1] + acts[0].box[3] > tall ? inside(acts[0].box[1] - tall / 3, 0, Math.max(0, page.size[1] - tall)) : 0;
  return (
    <div className="site-stop">
      <span className="site-arrive"><span className="site-frame">{pictured && <Shot api={api} page={page} down={down}>{acts.map((m, i) => <i key={i} className={`map-mark ${m.do}`} style={at(m.box, page.size)} />)}</Shot>}</span></span>
      <span className="mono" title={path}>{path}</span>
      <span className="meta">{acts.length ? acts.map((m) => `${VERB[m.do]} “${m.name}”`).join(', ') : tr('Arrive')}</span>
    </div>
  );
}

/** Tests that go over several pages, each drawn on the pages it goes over before it ever ran. */
export function Flows({ api, x, choice, onTrace }: { api: Api; x: Exploration; choice: Choice; onTrace: (paths: string[]) => void }) {
  const [open, setOpen] = useState('');
  const flows = x.drafts.filter((d) => !d.page && d.status !== 'rejected');
  if (!flows.length) return <p className="meta">No links of this app lead over several pages. With a model connected, Trace can draft journeys from what is on the pages.</p>;
  return (
    <>
      {flows.map((d) => (
        <section key={d.id} className={`tile site-flow ${d.status === 'accepted' || d.had ? 'kept' : ''}`} aria-label={d.title} onPointerEnter={() => onTrace(d.route.map((r) => r.path))} onPointerLeave={() => onTrace([])}>
          <div className="site-flow-head">
            <Pick d={d} choice={choice} />
            <div>
              <h3>{d.title} {d.writtenBy === 'ai' && <span className="badge ai">AI</span>}</h3>
              <span className="meta">{d.why}</span>
            </div>
            <Facts d={d} />
          </div>
          <div className="site-way">
            {d.route.map((r, i) => <Stop key={i} api={api} page={x.pages.find((p) => p.path === r.path)} path={r.path} marks={r.marks} />)}
            {d.ready && d.route.at(-1)?.marks.at(-1)?.do === 'click' && d.steps.at(-1)?.expected && <div className="site-stop"><span className="site-arrive"><span className="site-frame unknown said">{d.steps.at(-1)!.expected}</span></span></div>}
            {!d.ready && <div className="site-stop"><span className="site-arrive"><span className="site-frame unknown">?</span></span><span className="meta">Not seen yet: the runner sent nothing</span></div>}
          </div>
          {!d.ready && d.status === 'waiting' && !d.had && <Answer d={d} choice={choice} />}
          <button className="link" aria-expanded={open === d.id} onClick={() => setOpen(open === d.id ? '' : d.id)}>{open === d.id ? 'Hide the steps' : tr(`Show the ${d.steps.length} step${s(d.steps.length)}`)}</button>
          {open === d.id && <Steps d={d} />}
        </section>
      ))}
    </>
  );
}

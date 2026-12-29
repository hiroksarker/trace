import './testwall.css';
import { useEffect, useRef, useState } from 'react';
import type { Api, RunDetail, RunMap } from './api';
import { tr } from './i18n';
import { Icon } from './icons';
import { useKeys } from './PictureCompare';
import { clock, Picture, Progress, said, stateOf, stepOf } from './TestMap';

type Test = RunMap['tests'][number];

const GROUPS = ['running', 'failed', 'blocked', 'passed', 'skipped', 'waiting'];

/** The screen of a running test. The picture before stays until the next one is there, so it never flickers. */
function LiveScreen({ api, test }: { api: Api; test: Test }) {
  const [url, setUrl] = useState('');
  const shown = useRef('');
  useEffect(() => {
    if (test.live === null) return;
    let gone = false;
    api.liveScreen(test.id).then((u) => {
      if (gone) return URL.revokeObjectURL(u);
      const old = shown.current;
      setUrl((shown.current = u));
      if (old) setTimeout(() => URL.revokeObjectURL(old), 500);
    }, () => {});
    return () => void (gone = true);
  }, [api, test.id, test.live]);
  useEffect(() => () => URL.revokeObjectURL(shown.current), []);
  return url ? <img src={url} alt={tr(`What ${test.title} shows now`)} /> : null;
}

/** A finished test's video, playing without sound or controls. */
function Film({ api, id, again }: { api: Api; id: string; again: boolean }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let gone = false;
    let made = '';
    api.video(id).then((u) => (gone ? URL.revokeObjectURL(u) : setUrl((made = u))), () => {});
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [api, id]);
  return url ? <video src={url} muted playsInline autoPlay loop={again} aria-hidden="true" /> : null;
}

/** One bar for each step: done, being done, or the one that failed. */
function Steps({ test, run }: { test: Test; run: RunDetail }) {
  const evidence = run.results.find((r) => r.caseRef === test.caseRef)?.evidence;
  const at = test.doing?.findIndex((d) => d.step === test.now?.step) ?? -1;
  const marks = test.doing ? test.doing.map((_, i) => (i < at ? 'passed' : i === at ? 'now' : '')) : evidence?.map((s) => s.status as string) ?? [];
  return <span className="wall-steps" aria-hidden="true">{marks.map((m, i) => <i key={i} className={m} />)}</span>;
}

/** What a running test is doing, large, with its steps beside it. */
function Focus({ api, test, onClose }: { api: Api; test: Test; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLLIElement>(null);
  useEffect(() => box.current?.focus(), []);
  useEffect(() => void line.current?.scrollIntoView({ block: 'nearest' }), [test.now?.step]);
  useKeys((key) => key === 'Escape' && onClose());
  return (
    <div className="modal-back pic-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pic-dialog wall-focus" role="dialog" aria-modal="true" aria-label={test.title} tabIndex={-1} ref={box}>
        <div className="pic-head">
          <h3><span className="wall-live">Live</span> {test.title}</h3>
          <button className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        <div className="wall-large">
          <div className="wall-screen"><LiveScreen api={api} test={test} /></div>
          <ol>
            {test.doing?.map((d) => {
              const state = !test.now || d.step > test.now.step ? '' : d.step === test.now.step ? 'now' : 'passed';
              return <li key={d.step} className={state} ref={state === 'now' ? line : undefined}><i>{state === 'passed' ? <Icon name="check" /> : d.step}</i><span>{d.text}</span></li>;
            })}
          </ol>
        </div>
        <p className="player-step">{test.now ? said(test.now) : tr('Opening a browser')}</p>
      </div>
    </div>
  );
}

function Tile({ api, run, test, playing, onOpen }: { api: Api; run: RunDetail; test: Test; playing: boolean; onOpen: () => void }) {
  const [over, setOver] = useState(false);
  const live = test.status === 'running';
  const note = live ? (test.now ? said(test.now) : tr('Opening a browser'))
    : test.why ?? run.results.find((r) => r.caseRef === test.caseRef && r.status !== 'passed')?.message ?? '';
  return (
    <button className={`wall-tile ${test.status}`} onClick={onOpen} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)} onFocus={() => setOver(true)} onBlur={() => setOver(false)}>
      <span className="wall-screen">
        {live ? (test.now ? <LiveScreen api={api} test={test} /> : <span className="wall-none"><span className="auto-spin" /></span>) : <Picture load={api.shot} id={test.shot} alt="" />}
        {!live && test.filmed && (over || playing) && <Film api={api} id={test.id} again />}
        {live ? <span className="wall-live">Live</span> : <span className={`wall-badge ${test.status}`}><Icon name={stateOf(test.status).icon} /> {stateOf(test.status).label}</span>}
        {test.tookMs !== null && <span className="wall-time">{live ? clock(test.tookMs) : `${(test.tookMs / 1000).toFixed(1)}s`}</span>}
      </span>
      <Steps test={test} run={run} />
      <span className="wall-name">{test.title}</span>
      <span className="wall-note">{live && test.now && <b>{stepOf(test)}</b>} {note}</span>
    </button>
  );
}

/** A test without a screen, such as one of an API, on one line. */
function Line({ run, test, onOpen }: { run: RunDetail; test: Test; onOpen: () => void }) {
  const why = run.results.find((r) => r.caseRef === test.caseRef && r.status !== 'passed')?.message?.split('\n')[0];
  return (
    <button className={`wall-line ${test.status}`} onClick={onOpen}>
      <Icon name={stateOf(test.status).icon} /> <span>{test.title}{why && <span className="wall-why">{why}</span>}</span>
      <span className="meta">{test.tool ? TOOL[test.tool] ?? test.tool : tr('API test')}</span>
      <span className="wall-ms">{test.tookMs !== null && `${(test.tookMs / 1000).toFixed(1)}s`}</span>
    </button>
  );
}

const TOOL: Record<string, string> = { playwright: 'Playwright', jest: 'Jest', vitest: 'Vitest' };

/** Every test of a run as its own screen: live while it runs, its video afterwards. */
export function TestWall({ api, run, map, onVideo, onPick }: { api: Api; run: RunDetail; map: RunMap; onVideo: (caseRef: string) => void; onPick: (caseRef: string) => void }) {
  const [large, setLarge] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [find, setFind] = useState('');
  const [watching, setWatching] = useState('');
  useKeys((key) => key === 'Escape' && !document.querySelector('.modal-back') && setLarge(false));
  const watched = map.tests.find((t) => t.caseRef === watching && t.status === 'running');
  // Someone who watched a test to its end sees its video next.
  const over = map.tests.find((t) => t.caseRef === watching && t.status !== 'running' && t.status !== 'waiting');
  const ready = over && run.results.some((r) => r.caseRef === over.caseRef && r.evidence?.length);
  useEffect(() => {
    if (!over || !ready) return;
    setWatching('');
    if (over.filmed || over.shot) onVideo(over.caseRef);
  }, [over?.caseRef, ready]);
  const words = find.trim().toLowerCase();
  const listed = map.tests.filter((t) => !words || `${t.caseRef} ${t.title}`.toLowerCase().includes(words));
  const films = map.tests.some((t) => t.filmed);
  const open = (t: Test) => {
    if (t.status === 'running') return setWatching(t.caseRef);
    if (t.status === 'waiting') return;
    if (t.filmed || t.shot) return onVideo(t.caseRef);
    setLarge(false);
    onPick(t.caseRef);
  };
  return (
    <section className={`test-map test-wall ${large ? 'large' : ''}`} aria-label={tr('Test screens')}>
      <Progress map={map} />
      <div className="wall-tools">
        {map.tests.length > 6 && <input type="search" value={find} placeholder="Find a test" aria-label="Find a test" onChange={(e) => setFind(e.target.value)} />}
        <span className="spacer" />
        {films && <button aria-pressed={playing} onClick={() => setPlaying(!playing)}><Icon name={playing ? 'pause' : 'play'} /> {playing ? 'Stop the videos' : 'Play all videos'}</button>}
        <button onClick={() => setLarge(!large)}><Icon name={large ? 'close' : 'expand'} /> {large ? 'Close full screen' : 'Full screen'}</button>
      </div>
      <div className="wall-body">
        {GROUPS.map((g) => {
          const tests = listed.filter((t) => (GROUPS.includes(t.status) ? t.status : 'waiting') === g);
          // One that was skipped never had a screen.
          const seen = tests.filter((t) => t.web && g !== 'skipped');
          const lines = tests.filter((t) => !seen.includes(t));
          return tests.length > 0 && (
            <div key={g} className={`wall-group ${g}`}>
              <h4><i /> {stateOf(g).label} <span className="meta">{tests.length}</span></h4>
              {g === 'waiting'
                ? <p className="wall-queue">{tests.map((t) => <span key={t.caseRef}>{t.title}</span>)}</p>
                : (
                  <>
                    {seen.length > 0 && <div className="wall-grid">{seen.map((t) => <Tile key={t.caseRef} api={api} run={run} test={t} playing={playing} onOpen={() => open(t)} />)}</div>}
                    {lines.length > 0 && <div className="wall-lines">{lines.map((t) => <Line key={t.caseRef} run={run} test={t} onOpen={() => open(t)} />)}</div>}
                  </>
                )}
            </div>
          );
        })}
        {!listed.length && <p className="meta">No test has that name.</p>}
      </div>
      {watched && <Focus api={api} test={watched} onClose={() => setWatching('')} />}
    </section>
  );
}

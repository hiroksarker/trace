import { tr } from './i18n';
import { PictureDialog } from './PictureCompare';
import { FailedTests } from './failed/FailedTests';
import { SinceLastTime, StepProblems, useFailures, WhyItFailed } from './RunFailures';
import { RunMind } from './mindmap/Maps';
import { TestMap, useRunMap } from './TestMap';
import { TestWall } from './TestWall';
import { StepPlayer, VideoPlayer } from './StepPlayer';
import { useEffect, useState } from 'react';
import type { Api, BrowserPlan, RunDetail, StepEvidence } from './api';
import { Icon } from './icons';

const PHRASES = [
  'Go to "/login"',
  'Click "Sign in"',
  'Type "ann@example.com" into "Email"',
  'Select "Large" from "Size"',
  'Check "Remember me"',
  'Press Enter',
  'See "Welcome back"',
  'Not see "Error"',
  'URL contains "/orders"',
];

/**
 * Starts a browser run: cases whose steps are written in plain English, followed by a runner
 * in a real browser. Preview shows how each step was read before anything is queued.
 */
export function BrowserRunStart({ api, projectKey, onRun }: { api: Api; projectKey: string; onRun: (ref: string) => void }) {
  const [open, setOpen] = useState(false);
  const [baseUrl, setBaseUrl] = useState(() => localStorage.getItem('trace.browser.url') ?? '');
  const [which, setWhich] = useState(() => localStorage.getItem('trace.browser.cases') ?? 'browser');
  const [plan, setPlan] = useState<BrowserPlan | null>(null);
  // Runs follow the steps as written; AI rewriting is opt-in.
  const [useAi, setUseAi] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const body = () => {
    const refs = which.split(/[\s,]+/).filter(Boolean);
    const byRef = refs.length > 0 && refs.every((r) => /-TC-\d+$/i.test(r));
    return { baseUrl: baseUrl.trim(), ...(byRef ? { caseRefs: refs } : { tag: which.trim() }) };
  };
  const go = async (dryRun: boolean) => {
    setBusy(dryRun ? 'preview' : 'start');
    setError('');
    try {
      localStorage.setItem('trace.browser.url', baseUrl.trim());
      localStorage.setItem('trace.browser.cases', which.trim());
      const p = await api.startBrowserRun(projectKey, body(), dryRun, useAi);
      setPlan(p);
      if (!dryRun && p.run) onRun(p.run);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  return (
    <section className={`tile browser-start ${open ? 'open' : ''}`}>
      <div className="head-row">
        <h3>
          <Icon name="runs" /> Run automated browser tests
        </h3>
        <span className="spacer" />
        <button className="link" onClick={() => setOpen(!open)}>
          {open ? 'Hide' : 'Set up a run'}
        </button>
      </div>
      {!open && (
        <p className="meta">
          Write steps the way you'd tell a tester, such as <code>Click "Sign in"</code> and <code>See "Welcome back"</code>. A runner
          follows them in Chromium and records a screenshot of every step.
        </p>
      )}
      {open && (
        <>
          <div className="phrases">
            <span className="meta">The runner reads:</span>
            {PHRASES.map((p) => (
              <code key={p}>{p}</code>
            ))}
            <span className="meta">
              A step written any other way blocks its case instead of being guessed.
            </span>
            <label className="check-line">
              <input type="checkbox" checked={useAi} onChange={(e) => (setUseAi(e.target.checked), setPlan(null))} /> Let your team's
              Claude model rewrite steps the runner can't read (off by default)
            </label>
          </div>
          <div className="form-row">
            <label>
              App address
              <input value={baseUrl} placeholder="https://staging.example.com" onChange={(e) => (setBaseUrl(e.target.value), setPlan(null))} />
            </label>
            <label>
              Cases (a tag, or case ids)
              <input value={which} placeholder="smoke, or FD-TC-3 FD-TC-4" onChange={(e) => (setWhich(e.target.value), setPlan(null))} />
            </label>
            <span className="spacer" />
            <button disabled={!!busy || !baseUrl.trim() || !which.trim()} onClick={() => go(true)}>
              {busy === 'preview' ? 'Reading steps…' : 'Preview'}
            </button>
            <button className="primary" disabled={!!busy || !plan?.dryRun || !plan.runnable} onClick={() => go(false)}>
              {busy === 'start' ? 'Starting…' : `Start run${plan?.dryRun ? ` (${plan.runnable})` : ''}`}
            </button>
          </div>
          {error && <p className="error">{error}</p>}
          {plan && (
            <div className={`report ${plan.dryRun ? 'preview' : 'done'}`}>
              <strong>
                {plan.dryRun ? 'Preview: ' : `Started ${plan.run}: `}
                {plan.runnable} ready for the runner, {plan.blocked} blocked
                {plan.model ? ` · unclear steps read by ${plan.model}` : ''}
              </strong>
              <ul className="plan">
                {plan.cases.map((c) => (
                  <li key={c.caseRef} className={c.runnable ? 'ok' : 'blocked'}>
                    <Icon name={c.runnable ? 'check' : 'warn'} /> <span className="mono">{c.caseRef}</span> {c.title}
                    <span className="meta">
                      {c.runnable
                        ? ` · ${c.steps.length} steps, ${c.steps.reduce((n, s) => n + s.actions.length, 0)} actions`
                        : ` · ${c.blocked}`}
                    </span>
                    {c.steps
                      .filter((s) => s.rewritten)
                      .map((s) => (
                        <div key={s.index} className="rewrite">
                          Step {s.index} read by AI as <code>{s.rewritten!.action}</code>
                          {s.rewritten!.expected && (
                            <>
                              {' '}
                              then <code>{s.rewritten!.expected}</code>
                            </>
                          )}
                        </div>
                      ))}
                  </li>
                ))}
              </ul>
              {!plan.dryRun && (
                <p className="meta">
                  A browser runner picks these up, and results appear here as each case finishes. The Mac app has one built in, which uses
                  Google Chrome. With Docker, start one with <code>docker compose --profile runner up -d</code>.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** How a browser run is shown: a screen for each test, the pages they went to, a mind map, or every step in words. */
const VIEWS = ['screens', 'map', 'mind', 'list'] as const;
type RunView = (typeof VIEWS)[number];

const LOOK = { new: tr('New picture, waiting to be approved'), same: tr('Matches the approved picture'), changed: tr('Looks different') };

export function Shot({ api, id, alt, onZoom }: { api: Api; id: string; alt: string; onZoom: (url: string) => void }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let gone = false;
    let made = '';
    api.shot(id).then((u) => (gone ? URL.revokeObjectURL(u) : setUrl((made = u))), () => {});
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [api, id]);
  return url ? (
    <button className="shot" onClick={() => onZoom(url)} title="Show larger">
      <img src={url} alt={alt} />
    </button>
  ) : (
    <span className="shot empty" />
  );
}

const STATUS_ICON: Record<StepEvidence['status'], string> = { passed: 'check', failed: 'close', skipped: 'arrow' };

/** Each case of a browser run, step by step, with what the runner saw. */
export function BrowserResults({ api, run, onOpenRun, canRun, onRerun }: { api: Api; run: RunDetail; onOpenRun?: (ref: string) => void; canRun: boolean; onRerun: (ref: string) => void }) {
  // Until someone picks a case, show the first failure (or the first case), even as results arrive.
  const [picked, setOpenCase] = useState<string | null>(null);
  const openCase = picked ?? run.results.find((r) => r.status === 'failed')?.caseRef ?? run.results.find((r) => r.evidence?.length)?.caseRef ?? '';
  const [zoom, setZoom] = useState('');
  const [picture, setPicture] = useState('');
  const [playing, setPlaying] = useState('');
  const played = run.results.find((r) => r.caseRef === playing);
  const found = useFailures(api, run);
  const map = useRunMap(api, run);
  const show = (ref: string) => {
    setOpenCase(ref);
    setShown('list');
    requestAnimationFrame(() => document.getElementById(`result-${ref}`)?.scrollIntoView({ block: 'nearest' }));
  };
  const [shown, setShown] = useState<RunView>(() => VIEWS.find((v) => v === localStorage.getItem('trace.run.look')) ?? 'screens');
  const pick = (v: RunView) => {
    setShown(v);
    localStorage.setItem('trace.run.look', v);
  };
  const listed = !map || shown === 'list';
  const why = new Map(found?.failures.map((f) => [f.caseRef, f]));
  const close = () => setPlaying('');
  const waiting = run.results.filter((r) => r.status === 'untested').length;
  return (
    <div className="browser-results">
      <p className="meta">
        {run.base_url ? <>Ran against <code>{run.base_url}</code></> : 'Tests from your code'}
        {waiting ? ` · ${waiting} waiting for a runner` : ''}
      </p>
      {found && <SinceLastTime found={found} />}
      <FailedTests api={api} run={run} found={found} map={map} canRun={canRun} onRerun={onRerun} onOpenRun={onOpenRun} onSteps={show} onVideo={setPlaying} onZoom={setZoom} />
      {map && (
        <div className="pic-modes run-views" role="radiogroup" aria-label="Show the tests as">
          <button role="radio" aria-checked={shown === 'screens'} onClick={() => pick('screens')}>Screens</button>
          <button role="radio" aria-checked={shown === 'map'} onClick={() => pick('map')}>Map</button>
          <button role="radio" aria-checked={shown === 'mind'} onClick={() => pick('mind')}>Mind map</button>
          <button role="radio" aria-checked={shown === 'list'} onClick={() => pick('list')}>List</button>
        </div>
      )}
      {map && shown === 'screens' && <TestWall api={api} run={run} map={map} onVideo={setPlaying} onPick={show} />}
      {map && shown === 'map' && <TestMap api={api} map={map} onPick={show} />}
      {map && shown === 'mind' && <RunMind run={run} map={map} onTest={show} />}
      {listed && run.results.map((r) => (
        <article key={r.caseRef} id={`result-${r.caseRef}`} className={`bcase ${r.status}`}>
          <button className="bcase-head" onClick={() => setOpenCase(openCase === r.caseRef ? '' : r.caseRef)}>
            <span className={`pill ${r.status}`}>{r.status}</span>
            <span className="mono">{r.caseRef}</span> {r.title}
            {why.get(r.caseRef)?.change === 'new' && <span className="run-change new">Newly failed</span>}
            <span className="spacer" />
            <span className="meta">
              {r.evidence?.length ? `${r.evidence.length} steps` : ''}
              {r.duration_ms ? ` · ${(r.duration_ms / 1000).toFixed(1)}s` : ''}
              {r.recorded_by?.startsWith('runner:') ? ` · ${r.recorded_by.slice(7)}` : ''}
            </span>
          </button>
          {r.message && r.status !== 'passed' && <div className="message mono">{r.message}</div>}
          {openCase === r.caseRef && !!r.evidence?.length && (
            <>
            {why.has(r.caseRef) && <WhyItFailed f={why.get(r.caseRef)!} onOpenRun={onOpenRun} />}
            {(found?.videos[r.caseRef] || r.evidence.some((x) => x.shot)) && (
              <button className="play-steps" onClick={() => setPlaying(r.caseRef)}><Icon name="play" /> {found?.videos[r.caseRef] ? 'Watch the video' : 'Play the steps'}</button>
            )}
            <ol className="bsteps">
              {r.evidence.map((s) => (
                <li key={s.step} className={s.status}>
                  <span className={`dot ${s.status}`}>
                    <Icon name={STATUS_ICON[s.status]} />
                  </span>
                  <div className="what">
                    <div>{s.action || <span className="meta">(check only)</span>}</div>
                    {s.expected && <div className="meta">Expect: {s.expected}</div>}
                    {s.readAs && (
                      <div className="meta">
                        Read by AI as <code>{s.readAs}</code>
                      </div>
                    )}
                    {s.info && s.info.split('\n').map((line, i) => <div key={i} className="meta mono">{line}</div>)}
                    {s.healed?.map((h) => (
                      <div key={h.from} className="healed-note">
                        <Icon name="refresh" /> Found “{h.to}” where the step says “{h.from}”
                      </div>
                    ))}
                    {s.looks?.map((l) => (
                      <button key={l.picture} className={`look-note ${l.state}`} onClick={() => setPicture(l.picture)}>
                        <Icon name="eye" /> {l.name}: {LOOK[l.state]}{l.state !== 'same' && <span className="link">Compare</span>}
                      </button>
                    ))}
                    {s.note && <div className="note">{s.note}</div>}
                    {s.problems && <StepProblems list={s.problems} />}
                  </div>
                  {s.ms != null && <span className="meta ms">{(s.ms / 1000).toFixed(1)}s</span>}
                  {s.shot ? <Shot api={api} id={s.shot} alt={`Step ${s.step}`} onZoom={setZoom} /> : r.evidence!.some((x) => x.shot) && <span className="shot empty" />}
                </li>
              ))}
            </ol>
            </>
          )}
        </article>
      ))}
      {picture && <PictureDialog api={api} projectKey={run.ref.split('-RUN-')[0]} id={picture} onClose={() => setPicture('')} />}
      {played?.evidence && (found?.videos[playing]
        ? <VideoPlayer api={api} id={found.videos[playing]} title={played.title} steps={played.evidence} onClose={close} onResult={listed ? undefined : () => (close(), show(played.caseRef))} />
        : <StepPlayer api={api} title={played.title} steps={played.evidence} onClose={close} onResult={listed ? undefined : () => (close(), show(played.caseRef))} />)}
      {zoom && (
        <div className="modal-back" onClick={() => setZoom('')}>
          <img className="zoomed" src={zoom} alt="Screenshot" />
        </div>
      )}
    </div>
  );
}

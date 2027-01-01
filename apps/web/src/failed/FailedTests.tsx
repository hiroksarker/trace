import { useState } from 'react';
import type { Api, RunDetail, RunFailure, RunFailures, RunMap } from '../api';
import { Shot } from '../BrowserRun';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { CAUSE, CopyPrompt, SURE } from '../RunFailures';
import { STATUS } from '../TestRun';
import { whereItFailed } from './where';
import './failed.css';

/** Shown before someone asks for the rest. */
const FIRST = 3;

/** Each failed test at a glance: the step it stopped at, what was on the page, why, and a way to run only that test again. */
export function FailedTests({ api, run, found, map, canRun, onRerun, onOpenRun, onSteps, onVideo, onZoom }: {
  api: Api;
  run: RunDetail;
  found: RunFailures | null;
  map: RunMap | null;
  canRun: boolean;
  onRerun: (ref: string) => void;
  onOpenRun?: (ref: string) => void;
  onSteps: (caseRef: string) => void;
  onVideo: (caseRef: string) => void;
  onZoom: (url: string) => void;
}) {
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const failed = run.results.filter((r) => r.status === 'failed');
  if (!failed.length) return null;
  const facts = new Map(found?.failures.map((f) => [f.caseRef, f]));
  const pages = new Map(map?.tests.map((t) => [t.caseRef, t.route.at(-1)]));
  const again = async (which: string, refs: string[]) => {
    setBusy(which);
    setError('');
    try {
      onRerun((await api.rerunTests(run.ref, refs)).run);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const free = failed.filter((r) => facts.get(r.caseRef)?.again?.status !== 'untested').map((r) => r.caseRef);
  return (
    <section className="failed-tests" aria-label={tr('Failed tests')}>
      <div className="failed-head">
        <h4>{failed.length === 1 ? tr('1 failed test') : tr(`${failed.length} failed tests`)}</h4>
        <span className="spacer" />
        {canRun && found && free.length > 1 && (
          <button disabled={!!busy} title={tr('Starts a new run with only these tests')} onClick={() => void again('all', free)}>
            <Icon name="refresh" /> {busy === 'all' ? tr('Starting…') : tr(`Run these ${free.length} again`)}
          </button>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {(all ? failed : failed.slice(0, FIRST)).map((r) => {
        const w = whereItFailed(r);
        const f = facts.get(r.caseRef);
        const steps = r.evidence ?? [];
        const page = pages.get(r.caseRef);
        const shot = w.step?.shot ?? w.before.filter((s) => s.shot).at(-1)?.shot;
        return (
          <article key={r.caseRef} className="failed-test">
            <header>
              <span className="mono">{r.caseRef}</span> <b>{r.title}</b>
              {f?.change === 'new' && <span className="run-change new">Newly failed</span>}
            </header>
            <div className="failed-body">
              <div className="failed-where">
                {w.step && (
                  <p className="failed-at">
                    {/* A test in code only tells the steps it came to, so there is no total. */}
                    {!w.inStep ? tr(`Stopped after step ${w.step.step}`) : run.base_url ? tr(`Failed at step ${w.step.step} of ${steps.length}`) : tr(`Failed at step ${w.step.step}`)}
                  </p>
                )}
                {(page || w.line) && (
                  <p className="meta">
                    {page && <>On page <code>{page}</code></>}{page && w.line && ' · '}{w.line && <>In the code at <code>{w.line}</code></>}
                  </p>
                )}
                {w.step && (
                  <ol className="failed-flow">
                    {w.earlier > 0 && <li className="passed more">{w.earlier === 1 ? tr('1 earlier step passed') : tr(`${w.earlier} earlier steps passed`)}</li>}
                    {w.before.map((s) => <li key={s.step} className={s.status}><Icon name="check" /><span>{s.action || s.expected}</span></li>)}
                    <li className={w.step.status} aria-current="step">
                      <Icon name={w.inStep ? 'close' : 'check'} />
                      <span>
                        {w.step.action || w.step.expected}
                        {w.step.action && w.step.expected && <span className="meta">Expect: {w.step.expected}</span>}
                        {w.why && w.inStep && <span className="failed-why">{w.why}</span>}
                      </span>
                    </li>
                    {w.next && <li className="skipped"><Icon name="arrow" /><span>{w.next.action || w.next.expected} <span className="meta">Not reached</span></span></li>}
                  </ol>
                )}
                {w.why && !w.inStep && <p className="failed-why">{w.why}</p>}
                {f && <p className="failed-cause"><b>Likely cause: {CAUSE[f.cause]}</b> <span className="meta">({SURE[f.confidence]})</span> {f.reason}</p>}
              </div>
              {shot && <Shot api={api} id={shot} alt={tr(`What the page showed when ${r.caseRef} failed`)} onZoom={onZoom} />}
            </div>
            <footer>
              {canRun && f && f.again?.status !== 'untested' && (
                <button className="primary" disabled={!!busy} title={tr('Starts a new run with only this test, the same way as before')} onClick={() => void again(r.caseRef, [r.caseRef])}>
                  <Icon name="refresh" /> {busy === r.caseRef ? tr('Starting…') : tr('Run this test again')}
                </button>
              )}
              {(found?.videos[r.caseRef] || steps.some((s) => s.shot)) && (
                <button onClick={() => onVideo(r.caseRef)}><Icon name="play" /> {found?.videos[r.caseRef] ? tr('Watch it fail') : tr('Play the steps')}</button>
              )}
              {steps.length > 0 && <button onClick={() => onSteps(r.caseRef)}>See every step</button>}
              {f && <CopyPrompt text={f.prompt} label={tr('Copy fix prompt')} />}
              {f?.again && <Again again={f.again} onOpenRun={onOpenRun} />}
            </footer>
          </article>
        );
      })}
      {!all && failed.length > FIRST && <button className="link" onClick={() => setAll(true)}>{tr(`Show all ${failed.length} failed tests`)}</button>}
    </section>
  );
}

/** How it went when it ran again. */
function Again({ again, onOpenRun }: { again: NonNullable<RunFailure['again']>; onOpenRun?: (ref: string) => void }) {
  const run = onOpenRun ? <button className="link" onClick={() => onOpenRun(again.run)}>{again.run}</button> : again.run;
  if (again.status === 'untested') return <span className="failed-again">Running again in {run}</span>;
  return <span className="failed-again">Ran again in {run} <span className={`pill ${again.status}`}>{STATUS[again.status]?.label ?? again.status}</span></span>;
}

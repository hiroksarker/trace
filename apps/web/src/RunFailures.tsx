import { useEffect, useState } from 'react';
import type { Api, RunDetail, RunFailure, RunFailures } from './api';
import { tr } from './i18n';
import { Icon } from './icons';

/** What failed in a browser run and why. Read again whenever another test has a result. */
export function useFailures(api: Api, run: RunDetail): RunFailures | null {
  const [found, setFound] = useState<RunFailures | null>(null);
  const done = run.results.map((r) => r.status).join();
  useEffect(() => {
    let gone = false;
    // The results are there without it, so when it can't be read the page is as it was.
    api.runFailures(run.ref).then((f) => !gone && setFound(f), () => {});
    return () => {
      gone = true;
    };
  }, [api, run.ref, done]);
  return found;
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // A Trace opened over plain http has no clipboard of its own.
    const box = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(box);
    box.select();
    const copied = document.execCommand('copy');
    box.remove();
    if (!copied) throw new Error('not copied');
  }
}

export function CopyPrompt({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'' | 'copied' | 'failed'>('');
  const copy = () => copyText(text).then(() => setState('copied'), () => setState('failed')).then(() => setTimeout(() => setState(''), 2500));
  return (
    <button className="copy-prompt" onClick={() => void copy()} title="Steps, errors and the likely cause, to paste into a coding agent">
      <Icon name={state === 'copied' ? 'check' : 'copy'} /> <span aria-live="polite">{state === 'copied' ? tr('Copied') : state === 'failed' ? tr('Your browser did not allow it') : label}</span>
    </button>
  );
}

/** What is different from the time before, in one line. */
export function SinceLastTime({ found }: { found: RunFailures }) {
  const newly = found.failures.filter((f) => f.change === 'new').length;
  const still = found.failures.filter((f) => f.change === 'still').length;
  const first = found.failures.filter((f) => f.change === 'first').length;
  if (!found.failures.length && !found.fixed.length) return null;
  return (
    <div className="run-changes">
      {newly > 0 && <span className="run-change new">{tr(`${newly} newly failed`)}</span>}
      {still > 0 && <span className="run-change still">{tr(`${still} still failing`)}</span>}
      {first > 0 && <span className="run-change still">{tr(`${first} failed the first time it ran`)}</span>}
      {found.fixed.length > 0 && <span className="run-change fixed" title={found.fixed.map((f) => `${f.caseRef} ${f.title}`).join('\n')}>{tr(`${found.fixed.length} fixed`)}</span>}
      <span className="meta">since the time before</span>
      <span className="spacer" />
      {found.prompt && found.failures.length > 1 && <CopyPrompt text={found.prompt} label={tr('Copy fix prompt for all')} />}
    </div>
  );
}

export const CAUSE: Record<RunFailure['cause'], string> = {
  product_bug: tr('Product bug'), test_bug: tr('Test bug'), environment: tr('Environment'), flaky: tr('Flaky test'),
};
export const SURE: Record<RunFailure['confidence'], string> = { high: tr('quite sure'), medium: tr('likely'), low: tr('a guess') };

export function WhyItFailed({ f, onOpenRun }: { f: RunFailure; onOpenRun?: (ref: string) => void }) {
  return (
    <div className="why-failed">
      <div>
        <b>Likely cause: {CAUSE[f.cause]}</b> <span className="meta">({SURE[f.confidence]})</span>
        <p>{f.reason}</p>
        <p className="meta">
          {f.change === 'still' && <>Failed {f.times} times in a row. </>}
          {f.lastPassed ? <>Last passed in {onOpenRun ? <button className="link" onClick={() => onOpenRun(f.lastPassed!)}>{f.lastPassed}</button> : f.lastPassed}.</> : 'It has not passed here yet.'}
        </p>
      </div>
      <CopyPrompt text={f.prompt} label={tr('Copy fix prompt')} />
    </div>
  );
}

const KIND = { script: tr('Script error'), console: tr('Console error'), request: tr('Request') };

export function StepProblems({ list }: { list: { kind: 'script' | 'console' | 'request'; text: string }[] }) {
  return (
    <ul className="step-problems">
      {list.map((p, i) => <li key={i}><span>{KIND[p.kind]}</span> <code>{p.text}</code></li>)}
    </ul>
  );
}

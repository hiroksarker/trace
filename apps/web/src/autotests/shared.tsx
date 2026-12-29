import { locale, tr } from '../i18n';
import type { AutoRun, ScheduleBody } from '../api';
import './autotests.css';

export const when = (d: string) => new Date(d).toLocaleString(locale, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export const outcome = (r: AutoRun): 'failed' | 'blocked' | 'waiting' | 'passed' =>
  r.failed ? 'failed' : r.untested || !r.total ? 'waiting' : r.blocked ? 'blocked' : 'passed';

const say = (r: AutoRun) => tr(`${r.ref}: ${r.passed} of ${r.total} passed`);

/** The latest runs as marks, oldest first. Shape as well as colour says how each went. */
export function RunMarks({ runs, onOpenRun }: { runs: AutoRun[]; onOpenRun: (ref: string) => void }) {
  if (!runs.length) return <span className="meta">Not run yet</span>;
  return (
    <span className="run-marks">
      {[...runs].reverse().map((r) => (
        <button key={r.ref} className={`run-mark ${outcome(r)}`} title={`${say(r)} · ${when(r.at)}`} aria-label={say(r)} onClick={() => onOpenRun(r.ref)} />
      ))}
    </span>
  );
}

export const LastRun = ({ run, onOpenRun }: { run?: AutoRun; onOpenRun: (ref: string) => void }) =>
  run ? (
    <button className="link" onClick={() => onOpenRun(run.ref)}>
      {outcome(run) === 'waiting' ? tr(`${run.total - run.untested} of ${run.total} done`) : tr(`${run.passed} of ${run.total} passed`)}
    </button>
  ) : null;

/** 0 is Sunday. 3 January 2027 is one. */
export const dayName = (d: number, style: 'long' | 'short' = 'long') => new Date(Date.UTC(2027, 0, 3 + d)).toLocaleDateString(locale, { weekday: style, timeZone: 'UTC' });

/** A schedule in words: "Every weekday at 02:00". */
export function cadence(s: Pick<ScheduleBody, 'every' | 'step' | 'atTime' | 'weekdays' | 'monthDay'>): string {
  if (s.every === 'hour') return tr(s.step === 1 ? 'Every hour' : `Every ${s.step} hours`);
  if (s.every === 'day') return tr(s.step === 1 ? `Every day at ${s.atTime}` : `Every ${s.step} days at ${s.atTime}`);
  if (s.every === 'week') {
    const days = [...s.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    if (days.length === 7) return tr(`Every day at ${s.atTime}`);
    if (days.join() === '1,2,3,4,5') return tr(`Every weekday at ${s.atTime}`);
    return tr(`Every ${days.map((d) => dayName(d, days.length > 2 ? 'short' : 'long')).join(', ')} at ${s.atTime}`);
  }
  const day = tr(s.monthDay === 0 ? 'the last day' : `day ${s.monthDay}`);
  return tr(s.step === 1 ? `Every month on ${day} at ${s.atTime}` : `Every ${s.step} months on ${day} at ${s.atTime}`);
}

export const errorOf = (e: unknown) => (e as Error).message;

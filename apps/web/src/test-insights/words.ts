import type { Insight, TestFirstReason } from '../api';
import { locale, tr } from '../i18n';

const at = (day: string) => new Date(`${day}T00:00:00`);
/** "Jan 5", with the year only when it isn't this one. */
export const shortDay = (day: string) =>
  at(day).toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(at(day).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
export const longDay = (day: string) => at(day).toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' });
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
export const percent = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);

/** How long something takes, to the minute. */
export function span(ms: number): string {
  const all = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(all / 60);
  const m = all % 60;
  if (!h) return tr(`${m} min`);
  return m ? tr(`${h} h ${m} min`) : tr(`${h} h`);
}

/** When testing ends, in words, and what that rests on. */
export function forecast({ progress: p, due }: Pick<Insight, 'progress' | 'due'>): { tone: 'good' | 'bad' | 'plain'; title: string; why: string } {
  const f = p.forecast;
  const pace = p.perDay === null ? '' : p.perDay === 1 ? tr('1 test finished per day of testing') : tr(`${p.perDay.toLocaleString(locale)} tests finished per day of testing`);
  const need = f.daysNeeded === null ? '' : f.daysNeeded === 1 ? tr('1 more day of testing at this pace') : tr(`${f.daysNeeded} more days of testing at this pace`);
  switch (f.state) {
    case 'empty': return { tone: 'plain', title: tr('No tests yet'), why: '' };
    case 'not_started': return { tone: 'plain', title: tr('Not started'), why: tr('A date shows after the first day of results.') };
    case 'closed': return { tone: 'plain', title: tr(`Closed ${shortDay(f.date!)}`), why: p.left ? tr(`${p.left} without a result`) : '' };
    case 'done': return { tone: 'good', title: tr(`Finished ${shortDay(f.date!)}`), why: tr('Every test has a result.') };
    case 'stalled': return { tone: 'bad', title: tr(`No results for ${p.idleDays} days`), why: need };
    case 'unknown': return { tone: 'plain', title: tr('No date yet'), why: tr('Too few tests finish to work one out.') };
    case 'late': {
      const n = daysBetween(due!, f.date!);
      return { tone: 'bad', title: tr(`Done around ${shortDay(f.date!)}`), why: n === 1 ? tr('1 day after it is due') : tr(`${n} days after it is due`) };
    }
    default: return { tone: 'good', title: tr(`Done around ${shortDay(f.date!)}`), why: pace };
  }
}

const PRIORITY: Record<string, string> = { critical: tr('critical case'), high: tr('high priority case') };

export function reason(r: TestFirstReason): string {
  switch (r.kind) {
    case 'fixed': return tr(`${r.ref} was fixed: check it`);
    case 'open_bug': return tr(`${r.ref} is still open`);
    case 'failed_last': return tr('failed last time');
    case 'failures': return tr(`failed ${r.failed} of the last ${r.of} times`);
    case 'flaky': return tr('keeps switching between passed and failed');
    case 'never': return tr('never run before');
    case 'stale': return tr(`last run ${r.days} days ago`);
    case 'priority': return PRIORITY[r.priority] ?? tr(r.priority);
  }
}

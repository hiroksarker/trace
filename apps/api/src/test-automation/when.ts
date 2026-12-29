/** When a schedule runs next. Its times are those of its own time zone, so 09:00 stays 09:00 when the clocks change. */

export interface Schedule {
  every: 'hour' | 'day' | 'week' | 'month';
  /** Every how many hours, days or months. A week is always every week. */
  step: number;
  /** "09:00"; for hours, the time they are counted from. */
  atTime: string;
  /** 0 is Sunday. */
  weekdays: number[];
  /** 1 to 28, or 0 for the last day. */
  monthDay: number;
  timezone: string;
  /** "2027-01-15" */
  startsOn: string;
  endsOn: string | null;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The date in a time zone, as "2027-01-15". */
export function localDate(at: Date, tz: string): string {
  return wall(at, tz).slice(0, 10);
}

function wall(at: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at);
  const p = (t: string) => parts.find((x) => x.type === t)!.value;
  return `${p('year')}-${p('month')}-${p('day')}T${p('hour')}:${p('minute')}:${p('second')}Z`;
}

/** The moment a clock in `tz` shows this date and time. A time the clocks skip becomes the one just after. */
export function moment(date: string, time: string, tz: string): Date {
  const want = Date.parse(`${date}T${time}:00Z`);
  const off = (t: number) => Date.parse(wall(new Date(t), tz)) - t;
  const first = want - off(want);
  const second = want - off(first);
  return new Date(off(second) === off(first) ? second : Math.max(first, second));
}

const plus = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

function monthDate(from: string, months: number, day: number): string {
  const [y, m] = from.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, day === 0 ? last : day)).toISOString().slice(0, 10);
}

/** The first run after `after`, or null when the schedule has ended. */
export function nextRun(s: Schedule, after: Date): Date | null {
  const until = (at: Date) => (s.endsOn && localDate(at, s.timezone) > s.endsOn ? null : at);
  if (s.every === 'hour') {
    const first = moment(s.startsOn, s.atTime, s.timezone).getTime();
    const step = s.step * HOUR;
    return until(new Date(after.getTime() < first ? first : first + (Math.floor((after.getTime() - first) / step) + 1) * step));
  }
  const today = localDate(after, s.timezone);
  const from = today > s.startsOn ? today : s.startsOn;
  const on = (date: string) => {
    const at = moment(date, s.atTime, s.timezone);
    return date >= s.startsOn && at > after ? at : null;
  };
  if (s.every === 'month') {
    const [y, m] = s.startsOn.split('-').map(Number);
    const [ty, tm] = from.split('-').map(Number);
    const passed = (ty - y) * 12 + tm - m;
    for (let n = Math.floor(passed / s.step) * s.step; ; n += s.step) {
      const at = on(monthDate(s.startsOn, n, s.monthDay));
      if (at) return until(at);
    }
  }
  if (s.every === 'week') {
    if (!s.weekdays.length) return null;
    for (let i = 0; i <= 7; i++) {
      const date = plus(from, i);
      const at = s.weekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay()) ? on(date) : null;
      if (at) return until(at);
    }
    return null;
  }
  const passed = Math.round((Date.parse(from) - Date.parse(s.startsOn)) / DAY);
  for (let n = Math.floor(passed / s.step) * s.step; ; n += s.step) {
    const at = on(plus(s.startsOn, n));
    if (at) return until(at);
  }
}

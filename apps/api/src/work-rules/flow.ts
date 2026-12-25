/**
 * The flow report, worked out from status history: how long items spend in each status and
 * how often they come back to one (a Fix Required loop). Statuses say who owns the next step,
 * so time in a status is time waiting on that person.
 */

export interface StateMove {
  item: string;
  /** The status the item moved to, by name. */
  to: string;
  at: Date;
}

export interface ItemStart {
  item: string;
  /** The status the item was created in, by name, when known. */
  state: string | null;
  created: Date;
}

export interface FlowRow {
  state: string;
  /** Items that spent any time in the status in the window. */
  items: number;
  /** Times items entered it (the first status counts as an entry). */
  entries: number;
  /** Hours, over every stay that ended or is still going. */
  totalHours: number;
  avgHours: number;
  medianHours: number;
  /** Items in it now. */
  now: number;
  /** Items that entered it more than once: came back after leaving. */
  reentered: number;
}

export interface ItemFlow {
  item: string;
  /** Times the item entered each status. */
  entries: Record<string, number>;
  /** Hours the item spent in each status. */
  hours: Record<string, number>;
}

const HOUR = 3_600_000;

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round = (h: number) => Math.round(h * 10) / 10;

/**
 * Stays per item and status from each item's start and its moves, cut to [from, to].
 * Moves need not be sorted. A move to the status the item is already in is ignored.
 */
export function flow(starts: ItemStart[], moves: StateMove[], from: Date, to: Date): { states: FlowRow[]; items: ItemFlow[] } {
  const byItem = new Map<string, StateMove[]>();
  for (const m of moves) {
    const list = byItem.get(m.item) ?? [];
    list.push(m);
    byItem.set(m.item, list);
  }
  const stays = new Map<string, number[]>();
  const entries = new Map<string, number>();
  const holders = new Map<string, Set<string>>();
  const again = new Map<string, Set<string>>();
  const current = new Map<string, number>();
  const items: ItemFlow[] = [];

  for (const start of starts) {
    const list = (byItem.get(start.item) ?? []).sort((a, b) => a.at.getTime() - b.at.getTime());
    // Where the item was before its first recorded move: its first status, or where the first move left from.
    let state = start.state;
    let since = start.created;
    const mine: ItemFlow = { item: start.item, entries: {}, hours: {} };
    const enter = (s: string, at: Date) => {
      if (at > to || at < from) return;
      mine.entries[s] = (mine.entries[s] ?? 0) + 1;
    };
    const leave = (s: string | null, end: Date) => {
      if (!s) return;
      // Only the part of the stay inside the window counts.
      if (since > to || end < from) return;
      const hours = Math.max(0, Math.min(end.getTime(), to.getTime()) - Math.max(since.getTime(), from.getTime())) / HOUR;
      mine.hours[s] = (mine.hours[s] ?? 0) + hours;
    };
    if (state) enter(state, start.created);
    for (const m of list) {
      if (m.to === state) continue;
      leave(state, m.at);
      state = m.to;
      since = m.at;
      enter(state, m.at);
    }
    leave(state, to);
    if (state) current.set(state, (current.get(state) ?? 0) + 1);

    for (const [s, h] of Object.entries(mine.hours)) {
      const l = stays.get(s) ?? [];
      l.push(h);
      stays.set(s, l);
      (holders.get(s) ?? holders.set(s, new Set()).get(s)!).add(start.item);
    }
    for (const [s, n] of Object.entries(mine.entries)) {
      entries.set(s, (entries.get(s) ?? 0) + n);
      if (n > 1) (again.get(s) ?? again.set(s, new Set()).get(s)!).add(start.item);
    }
    mine.hours = Object.fromEntries(Object.entries(mine.hours).map(([k, v]) => [k, round(v)]));
    items.push(mine);
  }

  const names = new Set([...stays.keys(), ...entries.keys(), ...current.keys()]);
  const states = [...names].map((state) => {
    const hours = stays.get(state) ?? [];
    const total = hours.reduce((a, b) => a + b, 0);
    return {
      state,
      items: holders.get(state)?.size ?? 0,
      entries: entries.get(state) ?? 0,
      totalHours: round(total),
      avgHours: round(hours.length ? total / hours.length : 0),
      medianHours: round(median(hours)),
      now: current.get(state) ?? 0,
      reentered: again.get(state)?.size ?? 0,
    };
  });
  return { states, items };
}

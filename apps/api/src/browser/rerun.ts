/** A test of the run, with what it became when it ran again. */
export interface Ran {
  ref: string;
  status: string;
  deleted: boolean;
  /** The run where it waits or runs again right now. */
  waitingIn: string | null;
}

/** The tests to run again, or why not. Each can place an order or send a mail, so none runs twice at once. */
export function choose(ran: Ran[], asked?: string[]): { refs: string[] } | { error: string } {
  const by = new Map(ran.map((r) => [r.ref, r]));
  const wanted = asked ? [...new Set(asked.map((r) => r.toUpperCase()))] : ran.filter((r) => r.status === 'failed' && !r.deleted && !r.waitingIn).map((r) => r.ref);
  for (const ref of wanted) {
    const r = by.get(ref);
    if (!r) return { error: `${ref} is not in this run` };
    if (r.deleted) return { error: `${ref} is deleted, so it can't run again` };
    if (r.status === 'untested') return { error: `${ref} has not finished in this run yet` };
    if (r.waitingIn) return { error: `${ref} is already running again in ${r.waitingIn}` };
  }
  if (wanted.length) return { refs: wanted };
  const busy = ran.find((r) => r.status === 'failed' && r.waitingIn);
  return { error: busy ? `the failed tests are already running again in ${busy.waitingIn}` : 'no test in this run failed, so there is nothing to run again' };
}

/** "Smoke" and "Smoke (rerun)" both run again as "Smoke (rerun)". */
export const nameAgain = (name: string) => `${name.replace(/ \(rerun\)$/, '').slice(0, 190)} (rerun)`;

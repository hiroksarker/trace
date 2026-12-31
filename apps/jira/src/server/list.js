/** The property of a ticket that holds its test cases. */
export const PROPERTY = 'trace-tests';
/** Jira keeps at most 32,768 characters in a property. */
const MAX_BYTES = 32_000;
const STATUSES = ['passed', 'failed', 'blocked', 'skipped', 'untested'];

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

/** An http or https address, or nothing: what comes in must never become a link that runs code. */
export function webAddress(v) {
  try {
    const url = new URL(v);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href.slice(0, 1000) : '';
  } catch {
    return '';
  }
}

/** The list as this app knows it, with everything else left out; null when it isn't one. */
export function readList(v) {
  if (!v || typeof v !== 'object' || v.version !== 1 || !Array.isArray(v.tests)) return null;
  const list = {
    version: 1, url: webAddress(v.url), total: count(v.total),
    counts: Object.fromEntries(STATUSES.map((s) => [s, count(v.counts?.[s])])),
    tests: v.tests.slice(0, 500).filter((t) => t && typeof t === 'object').map((t) => ({
      ref: text(t.ref, 60), title: text(t.title, 200), status: STATUSES.includes(t.status) ? t.status : 'untested', run: text(t.run, 60) || null,
    })),
  };
  return new TextEncoder().encode(JSON.stringify(list)).length > MAX_BYTES ? null : list;
}

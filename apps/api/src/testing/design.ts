/**
 * Test design rules, deterministic and model-free: what a requirement's
 * wording owes in testing, how risky it is, what makes a test case weak, and
 * which exploratory sessions a person should run. The model may propose; these
 * rules decide. They read only text, so they work on any product.
 */

export type Tier = 'high' | 'medium' | 'low';

export interface Check {
  id: string;
  label: string;
  /** Wording in a test case that shows it makes this check. */
  evidence: RegExp;
}

export interface RiskRule {
  id: string;
  title: string;
  /** Wording in a criterion or story that triggers the rule. */
  pattern: RegExp;
  /** The rule fires only when the text also holds a number (a limit needs a value). */
  needsDigit?: boolean;
  checks: Check[];
}

const re = (s: string) => new RegExp(s, 'i');

/** Requirement wording → the checks a test plan then owes. */
export const RISK_RULES: RiskRule[] = [
  {
    id: 'limit', title: 'Numeric limit', needsDigit: true,
    pattern: re(String.raw`\b(min(imum)?|max(imum)?|limits?|at least|at most|up to|no more than|more than|less than|fewer than|greater than|exceed\w*|threshold|between \S+ and)\b|[<>]=?|≤|≥`),
    checks: [
      { id: 'limit_below', label: 'a value just inside the limit', evidence: re(String.raw`\b(below|under|less than|fewer than|inside|within|one less|minus one)\b`) },
      { id: 'limit_at', label: 'a value exactly at the limit', evidence: re(String.raw`\b(exactly|at the (limit|maximum|minimum)|equal\w*|maximum|minimum)\b`) },
      { id: 'limit_above', label: 'a value just past the limit', evidence: re(String.raw`\b(above|exceed\w*|more than|over|beyond|one more|reject\w*|refus\w*|block\w*)\b`) },
    ],
  },
  {
    id: 'permission', title: 'Role or permission rule',
    pattern: re(String.raw`\b(roles?|permissions?|admins?|unauthori[sz]ed|forbidden|access rights?|allowed to|not allowed|only (?:the |an? )?\w+ (?:can|may))\b`),
    checks: [
      { id: 'permission_ui', label: 'the screen for other roles (action hidden)', evidence: re(String.raw`\b(role|permission|not shown|hidden|disabled|cannot see|viewer|member)\b`) },
      { id: 'permission_api', label: 'the API for other roles (refused, not only a hidden button)', evidence: re(String.raw`\b(api|endpoint|403|forbidden|unauthori[sz]ed|request)\b`) },
    ],
  },
  {
    id: 'collection', title: 'List, search or report',
    pattern: re(String.raw`\b(lists?|search(es)?|filters?|history|dashboard|reports?)\b`),
    checks: [{ id: 'empty_result', label: 'an empty list or no results', evidence: re(String.raw`\b(empty|no results?|nothing found|zero (rows|items|results))\b`) }],
  },
  {
    id: 'submit', title: 'Submit action (create, send, order, pay)',
    pattern: re(String.raw`\b(pay|pays|payments?|charge[sd]?|transfers?|orders?|submit\w*|checkout|refunds?|place[sd]? an? order|send|sends)\b`),
    checks: [
      { id: 'double_submit', label: 'a double submit (one record, not two)', evidence: re(String.raw`\b(twice|double|duplicate\w*|again|repeat\w*|idempot\w*)\b`) },
      { id: 'retry', label: 'a timeout and retry (nothing duplicated or lost)', evidence: re(String.raw`\b(retr\w*|timeout|times out|network (loss|failure|drop)|reconnect\w*|offline)\b`) },
    ],
  },
  {
    id: 'stored_data', title: 'Change to stored data or settings',
    pattern: re(String.raw`\b(migrat\w*|upgrade[sd]?|existing (data|records|users|customers|orders|settings)|saved settings|backfill\w*)\b`),
    checks: [{ id: 'upgrade_keeps_data', label: 'data from the previous version', evidence: re(String.raw`\b(upgrade\w*|migrat\w*|previous (version|build)|existing data)\b`) }],
  },
  {
    id: 'cutoff', title: 'Cut-off or period boundary',
    pattern: re(String.raw`\b(closing time|end of day|nightly|cut-?off|midnight|business da(y|te)|time ?zones?|date range|expir\w*|(within|after|before|older than) \d+ (minutes?|hours?|days?))\b`),
    checks: [
      { id: 'cutoff_before', label: 'just before the cut-off', evidence: re(String.raw`\b(before|just before|one (minute|day) before|still valid)\b`) },
      { id: 'cutoff_after', label: 'just after the cut-off', evidence: re(String.raw`\b(after|just after|expired|past|next day)\b`) },
    ],
  },
  {
    id: 'async_event', title: 'Webhook, scheduled job or queued event',
    pattern: re(String.raw`\b(webhooks?|callbacks?|cron|scheduled jobs?|batch|queue[sd]?|every \d+ (minutes?|hours?))\b`),
    checks: [
      { id: 'event_duplicate', label: 'the same event delivered twice', evidence: re(String.raw`\b(delivered twice|duplicate (webhook|event|delivery)|same (event|webhook)|run twice|once only|only once)\b`) },
      { id: 'event_out_of_order', label: 'events arriving out of order or late', evidence: re(String.raw`\b(out of order|late|delayed|older event|stale)\b`) },
    ],
  },
  {
    id: 'authentication', title: 'Sign-in, password or code',
    pattern: re(String.raw`\b(log ?in|sign ?in|passwords?|passcode|PINs?|OTP|verification code|2FA|MFA|lock(ed)? ?out|forgot)\b`),
    checks: [
      { id: 'auth_wrong', label: 'a wrong password or code', evidence: re(String.raw`\b(wrong|incorrect|invalid|bad) (PIN|password|passcode|code|credentials?)\b`) },
      { id: 'auth_lockout', label: 'repeated failures (lock or slow down)', evidence: re(String.raw`\b(lock\w*|consecutive (wrong|failed)|too many attempts|rate limit\w*)\b`) },
    ],
  },
  {
    id: 'sensitive_data', title: 'Personal data shown or exported',
    pattern: re(String.raw`\b(exports?|customer (details|profile)|personal data|email address(es)?|phone numbers?|card numbers?)\b`),
    checks: [{ id: 'data_masked', label: 'sensitive values masked or left out', evidence: re(String.raw`\b(mask\w*|last (4|four)|only the last|redact\w*|hidden)\b`) }],
  },
  {
    id: 'approval', title: 'Approval or override',
    pattern: re(String.raw`\b(manager (approval|override)|approv\w*|overrid\w*|sign[- ]off)\b`),
    checks: [
      { id: 'control_bypass', label: 'cancelling or skipping the approval', evidence: re(String.raw`\b(cancel\w*|dismiss\w*|skip\w*|without (the |an? )?approv\w*)\b`) },
      { id: 'audit_record', label: 'a record of who approved', evidence: re(String.raw`\b(audit|history|recorded|log(ged)?)\b`) },
    ],
  },
  {
    id: 'feature_flag', title: 'Feature flag or toggle',
    pattern: re(String.raw`\b(feature flags?|toggles?|turned (on|off)|switch(ed)? (on|off))\b`),
    checks: [{ id: 'flag_off', label: 'the behaviour with the flag off', evidence: re(String.raw`\b(disabled|turned off|switched off|flag (is )?off|toggle (is )?off)\b`) }],
  },
  {
    id: 'performance', title: 'Speed or volume statement',
    pattern: re(String.raw`\b(response time|latency|real[- ]time|instant\w*|fast\w*|quick\w*|peak|concurrent\w*|simultaneous\w*|per (second|minute)|throughput|bulk|SLA|within \d+ ?(ms|milliseconds?|seconds?|s)\b)`),
    checks: [{ id: 'perf_measured', label: 'a measured time or volume, not "fast"', evidence: re(String.raw`\b\d+ ?(ms|milliseconds?|seconds?|s|items|rows|users|requests)\b`) }],
  },
];

/** Rules that make a requirement high risk on their own. */
const HIGH_RULES = new Set(['permission', 'authentication', 'sensitive_data', 'approval', 'stored_data']);
/** Rules that make it at least medium. */
const MEDIUM_RULES = new Set(['limit', 'submit', 'cutoff', 'async_event', 'feature_flag', 'performance']);

/** The risk rules a text triggers. */
export function rulesFor(text: string): RiskRule[] {
  const t = text ?? '';
  return RISK_RULES.filter((r) => r.pattern.test(t) && (!r.needsDigit || /\d/.test(t)));
}

export interface ItemRisk {
  tier: Tier;
  why: string[];
}

/**
 * How risky a ticket is, from its words, priority and open bugs. Security,
 * personal data, approvals and stored data are high on their own; limits,
 * submits and timing are medium.
 */
export function tierFor(text: string, opts: { priority?: string; openBugs?: number; criticalBugs?: number } = {}): ItemRisk {
  const rules = rulesFor(text);
  const why: string[] = [];
  let tier: Tier = 'low';
  const high = rules.filter((r) => HIGH_RULES.has(r.id));
  const medium = rules.filter((r) => MEDIUM_RULES.has(r.id));
  if (high.length) {
    tier = 'high';
    why.push(...high.map((r) => r.title.toLowerCase()));
  }
  if ((opts.criticalBugs ?? 0) > 0) {
    tier = 'high';
    why.push(`${opts.criticalBugs} open critical bug${opts.criticalBugs === 1 ? '' : 's'}`);
  }
  if (opts.priority === 'urgent') {
    tier = 'high';
    why.push('urgent priority');
  }
  if (tier !== 'high') {
    if (medium.length) {
      tier = 'medium';
      why.push(...medium.map((r) => r.title.toLowerCase()));
    }
    if (opts.priority === 'high') {
      tier = 'medium';
      why.push('high priority');
    }
    if ((opts.openBugs ?? 0) > 0) {
      tier = 'medium';
      why.push(`${opts.openBugs} open bug${opts.openBugs === 1 ? '' : 's'}`);
    }
  }
  return { tier, why: why.length ? why : ['no risk signal'] };
}

// ---- test case quality ----

export interface CaseText {
  title: string;
  preconditions?: string;
  steps: { action: string; expected?: string | null }[];
}

export interface Finding {
  code: 'no_steps' | 'no_expected' | 'vague_expected' | 'shown_only' | 'two_outcomes' | 'no_state_checked';
  severity: 'error' | 'warning';
  message: string;
}

const VAGUE = [
  /^works( fine| correctly| properly)?\.?$/i,
  /^(it )?should work\b/i,
  /^as expected\.?$/i,
  /\bworks as expected\b/i,
  /^(the )?(system|app|application|page) (behaves|responds|works) (correctly|properly|as expected)\.?$/i,
  /^(correct|proper|appropriate) (behaviou?r|result|response)\.?$/i,
  /^(success|successful|pass|passed|ok|done|it works)\.?$/i,
  /^(error|an error)( is)?( shown| displayed)?\.?$/i,
];
const SHOWN_ONLY = /^[^;,]*\b(is|are|gets?|becomes?) (shown|displayed|visible|opened|loaded)\.?$/i;
const QUOTED = /["'‘“]([^"'’”]{3,80})["'’”]/;
const TWO_OUTCOMES = new RegExp(
  String.raw`\(or [^)]{2,80}\)|\b(as )?per (the )?(product|business) (rules?|decisions?)\b|\bif (it is |this is |that is )?(not )?supported\b|` +
    String.raw`\beither\b[^.;]{3,80}\bor\b|\bTBD\b|\bto be (confirmed|decided)\b|\bor (an? )?error\b`,
  'i',
);
const CHANGES_DATA = /\b(pay|submit|confirm|save|transfer|place|close|refund|delete|remove|create|approve|cancel|void|reopen|edit|update|add)\w*\b/i;
const STATE_WORDS = new RegExp(
  String.raw`\b(balance|status|total|amount|record|saved|stored|database|updated|created|deleted|removed|history|count|charged|refunded|` +
    String.raw`cancel\w*|voided|clos(e|es|ed)|opens?|stays|remains|unchanged|disabled|enabled|empty|paid|completed|declined|rejected|` +
    String.raw`locked|blocked|listed|shows "|reads|equals?|is now|changes to|moves to|no longer)\b|\d`,
  'i',
);

/** What makes a case weak: it would pass whether or not the product is right. */
export function lintCase(c: CaseText): Finding[] {
  const out: Finding[] = [];
  const steps = (c.steps ?? []).filter((s) => s && String(s.action ?? '').trim());
  if (!steps.length) {
    out.push({ code: 'no_steps', severity: 'error', message: 'No steps: a tester cannot repeat it.' });
    return out;
  }
  const expected = steps.map((s) => String(s.expected ?? '').trim()).filter(Boolean);
  if (!expected.length) {
    out.push({ code: 'no_expected', severity: 'error', message: 'No step says what should happen, so it cannot fail.' });
    return out;
  }
  const vague = expected.find((e) => VAGUE.some((v) => v.test(e)));
  if (vague) {
    out.push({ code: 'vague_expected', severity: 'error', message: `"${vague}" passes whatever the app does. Say what is shown or stored.` });
  }
  const shown = expected.find((e) => SHOWN_ONLY.test(e) && !QUOTED.test(e) && !STATE_WORDS.test(e));
  if (shown) {
    out.push({ code: 'shown_only', severity: 'warning', message: `"${shown}" only says something appears. Say what it shows: its text, value or state.` });
  }
  const two = expected.find((e) => TWO_OUTCOMES.test(e));
  if (two) {
    out.push({
      code: 'two_outcomes', severity: 'error',
      message: `"${two}" allows two outcomes, so it passes either way. Ask which one is right and assert that one.`,
    });
  }
  const actions = steps.map((s) => s.action).join(' ');
  const last = expected[expected.length - 1];
  if (CHANGES_DATA.test(actions) && !expected.some((e) => STATE_WORDS.test(e)) && !QUOTED.test(last)) {
    out.push({
      code: 'no_state_checked', severity: 'warning',
      message: 'The steps change data but no result checks what was saved (a status, total, record or count). A message alone is weak evidence.',
    });
  }
  return out;
}

const words = (s: string) =>
  new Set(
    s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !['the', 'and', 'with', 'verify', 'check', 'that', 'for'].includes(w)),
  );

/** Shared words over all words, from 0 to 1. */
function jaccard(x: Set<string>, y: Set<string>): number {
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared);
}

/** How alike two titles are, from 0 to 1 (shared words over all words). */
export function similarity(a: string, b: string): number {
  return jaccard(words(a), words(b));
}

/** Title similarity a pair needs before its steps are compared too. */
const TITLE_FLOOR = 0.6;

/**
 * Pairs of cases whose titles and steps say nearly the same thing.
 * Each case's words are read once, and only cases that share one of their rarest title words are
 * compared (prefix filtering: two titles alike by TITLE_FLOOR must share one), so thousands of
 * cases take milliseconds rather than comparing every pair.
 */
export function duplicates<T extends CaseText & { ref: string }>(cases: T[], threshold = 0.75): { a: T; b: T; score: number }[] {
  const text = (c: CaseText) => `${c.title} ${(c.steps ?? []).map((s) => `${s.action} ${s.expected ?? ''}`).join(' ')}`;
  const titles = cases.map((c) => words(c.title));
  const freq = new Map<string, number>();
  for (const t of titles) for (const w of t) freq.set(w, (freq.get(w) ?? 0) + 1);
  const byRarity = (x: string, y: string) => freq.get(x)! - freq.get(y)! || (x < y ? -1 : x > y ? 1 : 0);
  const index = new Map<string, number[]>();
  const fulls: (Set<string> | undefined)[] = [];
  const full = (i: number) => (fulls[i] ??= words(text(cases[i])));
  const out: { a: T; b: T; score: number; i: number; j: number }[] = [];
  for (let j = 0; j < cases.length; j++) {
    const sorted = [...titles[j]].sort(byRarity);
    const prefix = sorted.slice(0, sorted.length - Math.ceil(TITLE_FLOOR * sorted.length) + 1);
    const seen = new Set<number>();
    for (const w of prefix) {
      for (const i of index.get(w) ?? []) {
        if (seen.has(i)) continue;
        seen.add(i);
        const t = jaccard(titles[i], titles[j]);
        if (t < TITLE_FLOOR) continue;
        // The title says what is tested, so it weighs more than the steps' wording.
        const score = Math.round((0.7 * t + 0.3 * jaccard(full(i), full(j))) * 100) / 100;
        if (score >= threshold) out.push({ a: cases[i], b: cases[j], score, i, j });
      }
    }
    for (const w of prefix) (index.get(w) ?? index.set(w, []).get(w)!).push(j);
  }
  // Highest score first; ties in list order, as comparing every pair in turn would give.
  return out.sort((p, q) => q.score - p.score || p.i - q.i || p.j - q.j).map(({ a, b, score }) => ({ a, b, score }));
}

/** The checks a criterion owes, and which of them its cases make. */
export function owedChecks(criterion: string, cases: (CaseText & { ref: string })[]) {
  const out: { rule: string; ruleTitle: string; check: string; label: string; coveredBy: string | null }[] = [];
  for (const rule of rulesFor(criterion)) {
    for (const check of rule.checks) {
      const by = cases.find((c) =>
        check.evidence.test([c.title, c.preconditions ?? '', ...(c.steps ?? []).map((s) => `${s.action} ${s.expected ?? ''}`)].join(' ')),
      );
      out.push({ rule: rule.id, ruleTitle: rule.title, check: check.id, label: check.label, coveredBy: by?.ref ?? null });
    }
  }
  return out;
}

// ---- exploratory charters ----

export interface CharterKind {
  kind: string;
  title: string;
  /** Explore … with … to discover …, the usual charter sentence. */
  explore: string;
  with: string;
  discover: string;
  setup: string;
  ideas: string[];
  /** Minutes. */
  box: number;
  /** Fires on these risk rules, or on this wording. Without either it is always suggested. */
  rules?: string[];
  pattern?: RegExp;
}

export const CHARTER_KINDS: CharterKind[] = [
  {
    kind: 'open_session', title: 'Survey, then free exploration', box: 45,
    explore: 'the changed feature and what surrounds it', with: 'no script: the product, its documents and your curiosity',
    discover: 'what it really does, and anything that looks wrong, slow or surprising',
    setup: 'The build under test and a test account. Read the story, not the test cases: they would steer you back to what is covered.',
    ideas: [
      'First ten minutes: open every screen, menu, setting and message the change touches and list them. Mark what the plan never mentions.',
      'Then stay with whatever looked odd, slow or surprising, and vary it.',
      'Do something harmless but unusual at each step: another order, extra clicks, back and forward, change your mind halfway.',
      'Compare with the nearest similar feature and with the last release: what differs that nobody announced?',
      'Write down every question the story could not answer.',
    ],
  },
  {
    kind: 'double_submit', title: 'Double submit and repeated clicks', box: 30, rules: ['submit'],
    explore: 'the confirm, save and submit actions', with: 'fast and repeated clicks or taps', discover: 'an action that happens twice',
    setup: 'A test account, and a view that shows the records the action creates.',
    ideas: [
      'Double-click and triple-click the confirm button.',
      'Confirm, go back, confirm again.',
      'Confirm while the previous request is still spinning.',
      'Submit the same form from two tabs.',
      'After success, refresh and confirm again.',
    ],
  },
  {
    kind: 'slow_network', title: 'Slow network, timeout and retry', box: 30, rules: ['submit', 'async_event'],
    pattern: /\b(retr(y|ies)|timeouts?|network|latency|slow|webhooks?|callbacks?)\b/i,
    explore: 'actions that wait for the server or another service', with: 'a throttled or dropped connection',
    discover: 'retries that duplicate or lose the action',
    setup: 'Network throttling in the browser developer tools, or a proxy.',
    ideas: [
      'Throttle to a slow connection and submit.',
      'Cut the network right after submitting, then restore it.',
      'Let the request time out, then retry from the error message.',
      'Close the tab while the request is in flight, then come back.',
      'Check that exactly one record exists, with the right status.',
    ],
  },
  {
    kind: 'concurrency', title: 'Two people on the same record', box: 30,
    pattern: /\b(same (record|item|account|cart|order)|shared|(two|other|several|multiple) (users|people|devices)|another (user|device)|concurren\w*|simultaneous\w*|at the same time|locks?|locked|real[- ]time)\b/i,
    explore: 'one record', with: 'two browsers or users acting on it at once', discover: 'a race that leaves it wrong',
    setup: 'Two browsers signed in to the same workspace, looking at the same record.',
    ideas: [
      'Edit in browser A while browser B saves or deletes.',
      'Both submit within a second of each other.',
      'Act on a stale screen in A after B changed the record.',
      'Check which change wins and that counts and statuses add up.',
    ],
  },
  {
    kind: 'session', title: 'Session expiry and role changes mid-flow', box: 30, rules: ['permission', 'authentication'],
    explore: 'a flow in progress', with: 'the session ending or the role changing under it',
    discover: 'actions that still work, or break badly, afterwards',
    setup: 'Two accounts with different roles, and a way to change a role or end a session.',
    ideas: [
      'Let the session expire on the last step, then submit.',
      'Sign the same user out in another tab, then act.',
      'Remove the role while the user is on the screen, then submit.',
      'After sign-out, the back button and a saved link must not show the previous user\'s data.',
    ],
  },
  {
    kind: 'boundaries', title: 'Limits, empties and odd values', box: 30, rules: ['limit', 'collection', 'cutoff'],
    explore: 'every field, limit and list in the change', with: 'values at, just inside and just past each edge',
    discover: 'values the product accepts, rejects or shows wrongly',
    setup: 'A test account and a list of the limits the story names.',
    ideas: [
      'Each limit: one below, exactly at, one above.',
      'Empty values, only spaces, very long text, emoji and other scripts.',
      'Lists with zero, one and many rows; filters that match nothing.',
      'Dates on the edge: midnight, month end, another time zone.',
    ],
  },
  {
    kind: 'data_exposure', title: 'Personal data and who can see it', box: 30, rules: ['sensitive_data', 'permission'],
    explore: 'screens, exports and messages that show people\'s data', with: 'accounts of each role, and the exported files',
    discover: 'data shown to someone who should not see it',
    setup: 'Accounts with each role; a way to open exports and emails.',
    ideas: [
      'Open the same record as each role.',
      'Export, then read the file: what is in it that the screen hides?',
      'Change an id in the address bar to another workspace\'s record.',
      'Read error messages: do they name people or show internal values?',
    ],
  },
  {
    kind: 'unspecified', title: 'Behaviour the story leaves open', box: 30,
    explore: 'what the acceptance criteria do not decide', with: 'the build under test',
    discover: 'what the product does today, recorded for the product owner, never as an expected result',
    setup: 'The story and its open questions; somewhere to record each observation.',
    ideas: [
      'For each criterion, ask what happens just outside it.',
      'Try the error paths the story never mentions.',
      'Record what you saw, and ask the product owner whether it is right.',
    ],
  },
];

/** The charter kinds a ticket's text suggests, with the reason. */
export function suggestCharters(text: string, opts: { noCriteria?: boolean } = {}): { kind: CharterKind; why: string }[] {
  const rules = rulesFor(text);
  const ruleIds = new Set(rules.map((r) => r.id));
  const out: { kind: CharterKind; why: string }[] = [];
  for (const k of CHARTER_KINDS) {
    if (k.kind === 'open_session') out.push({ kind: k, why: 'always: a session with no script finds what nobody predicted' });
    else if (k.kind === 'unspecified') {
      if (opts.noCriteria) out.push({ kind: k, why: 'the story has no acceptance criteria' });
    } else {
      const hit = (k.rules ?? []).find((r) => ruleIds.has(r));
      if (hit) out.push({ kind: k, why: RISK_RULES.find((r) => r.id === hit)!.title.toLowerCase() });
      else if (k.pattern?.test(text)) out.push({ kind: k, why: `"${text.match(k.pattern)![0]}" in the story` });
    }
  }
  return out;
}

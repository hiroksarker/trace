/** A test case Trace could pick, with the stories it covers. */
export interface Candidate {
  id: string;
  ref: string;
  title: string;
  automationKey: string | null;
  stories: { ref: string; title: string }[];
}

/** Evidence from history, gathered by the caller for the changed files. */
export interface Evidence {
  /** caseId -> past commits that touched a changed file and were linked to a story this case covers. */
  coChanged: Map<string, { file: string; story: string; commits: number }[]>;
  /** caseId -> times the case failed in a run at a commit that touched a changed file. */
  failedAfter: Map<string, { file: string; failures: number }[]>;
  /** Cases that failed in one of the project's last 3 runs. */
  recentlyFailing: Set<string>;
}

export interface Pick {
  ref: string;
  title: string;
  automationKey: string | null;
  score: number;
  reasons: string[];
}

export const WEIGHTS = {
  testFileChanged: 100,
  perCoChange: 25,
  maxCoChange: 75,
  perFailure: 30,
  maxFailure: 90,
  perWord: 12,
  maxWords: 3,
  recentlyFailing: 8,
} as const;

const STOP = new Set([
  'src', 'lib', 'app', 'apps', 'test', 'tests', 'spec', 'specs', 'e2e', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'go', 'py',
  'rb', 'java', 'kt', 'index', 'main', 'mod', 'components', 'component', 'utils', 'util', 'helpers', 'internal',
  'pkg', 'cmd', 'the', 'and', 'with', 'for', 'from', 'into', 'when', 'shows', 'show', 'can', 'should', 'web',
  'api', 'service', 'services', 'controller', 'module', 'dto', 'types', 'common', 'core', 'cypress', 'playwright',
]);

/** Meaningful words in a path or title: `src/checkout/CardForm.tsx` -> checkout, card, form. */
export function words(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || STOP.has(raw) || /^\d+$/.test(raw)) continue;
    // Plurals and simple verb forms: cards -> card, payments -> payment, pays -> pay.
    const w = raw.length > 4 && raw.endsWith('s') && !raw.endsWith('ss') ? raw.slice(0, -1) : raw;
    if (!STOP.has(w)) out.add(w);
  }
  return out;
}

/** The test file in an automation key such as `checkout.spec.ts > pays by card`. */
export function testFile(automationKey: string | null): string | null {
  const file = automationKey?.split(' > ')[0]?.trim();
  return file && /\.[a-z]{1,5}$/i.test(file) ? file : null;
}

/** True when a changed path is that test file: same path, or ends with it. */
export function sameFile(changed: string, file: string): boolean {
  const a = changed.replace(/\\/g, '/').replace(/^\.\//, '');
  const b = file.replace(/\\/g, '/').replace(/^\.\//, '');
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * Ranks test cases for a change, from four signals: the test file itself
 * changed; the file changed before with a story the case covers; the case
 * failed after an earlier change to the file; and the file and the case
 * share words. Each pick says why, so a person can check it.
 */
export function rankTests(files: string[], cases: Candidate[], ev: Evidence, limit: number): {
  picks: Pick[];
  unmatchedFiles: string[];
} {
  const fileWords = files.map((f) => ({ file: f, words: words(f) }));
  const matched = new Set<string>();
  const picks: Pick[] = [];

  for (const c of cases) {
    let score = 0;
    const reasons: string[] = [];

    const tf = testFile(c.automationKey);
    const changedTest = tf ? files.find((f) => sameFile(f, tf)) : undefined;
    if (changedTest) {
      score += WEIGHTS.testFileChanged;
      reasons.push(`its test file ${changedTest} changed`);
      matched.add(changedTest);
    }

    const co = ev.coChanged.get(c.id) ?? [];
    if (co.length) {
      const commits = co.reduce((n, x) => n + x.commits, 0);
      score += Math.min(WEIGHTS.maxCoChange, commits * WEIGHTS.perCoChange);
      const top = [...co].sort((a, b) => b.commits - a.commits)[0];
      reasons.push(`${top.file} changed with ${top.story} in ${plural(top.commits, 'past commit')}`);
      co.forEach((x) => matched.add(x.file));
    }

    const failed = ev.failedAfter.get(c.id) ?? [];
    if (failed.length) {
      const failures = failed.reduce((n, x) => n + x.failures, 0);
      score += Math.min(WEIGHTS.maxFailure, failures * WEIGHTS.perFailure);
      const top = [...failed].sort((a, b) => b.failures - a.failures)[0];
      reasons.push(`failed ${failures === 1 ? 'once' : `${failures} times`} after changes to ${top.file}`);
      failed.forEach((x) => matched.add(x.file));
    }

    const caseWords = words([c.title, c.automationKey ?? '', ...c.stories.map((s) => s.title)].join(' '));
    let best: { file: string; shared: string[] } | null = null;
    for (const fw of fileWords) {
      const shared = [...fw.words].filter((w) => caseWords.has(w));
      if (shared.length && (!best || shared.length > best.shared.length)) best = { file: fw.file, shared };
    }
    if (best && !changedTest) {
      const n = Math.min(WEIGHTS.maxWords, best.shared.length);
      score += n * WEIGHTS.perWord;
      reasons.push(`${best.file} and this test both mention ${best.shared.slice(0, n).map((w) => `"${w}"`).join(', ')}`);
      matched.add(best.file);
    }

    if (score > 0 && ev.recentlyFailing.has(c.id)) {
      score += WEIGHTS.recentlyFailing;
      reasons.push('failed in one of the last 3 runs');
    }

    if (score > 0) picks.push({ ref: c.ref, title: c.title, automationKey: c.automationKey, score, reasons });
  }

  picks.sort((a, b) => b.score - a.score || a.ref.localeCompare(b.ref, undefined, { numeric: true }));
  return { picks: picks.slice(0, limit), unmatchedFiles: files.filter((f) => !matched.has(f)) };
}

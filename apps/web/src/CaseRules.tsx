import { tr } from './i18n';
import { useEffect, useState } from 'react';
import type { Api, CaseRules, ResultStatus, ResultStatusDef } from './api';
import { STATUS } from './TestRun';

const RULES: { key: keyof CaseRules; label: string; help: string; needs?: keyof CaseRules }[] = [
  {
    key: 'enforced',
    label: tr('Require steps and an expected result'),
    help: tr('A case can’t be saved without a title, at least one step and at least one expected result (or, for a text case, the steps and the expected result).'),
  },
  {
    key: 'everyStepExpected',
    label: tr('Every step needs its own expected result'),
    help: tr('Each step says what should happen, so a tester can tell exactly where it failed.'),
    needs: 'enforced',
  },
  {
    key: 'requireReference',
    label: tr('Cases must test a story, epic or acceptance criterion'),
    help: tr('A case has to be mapped before it can go for review, so every case traces back to a requirement.'),
  },
  {
    key: 'requireReview',
    label: tr('Review cases before they’re used'),
    help: tr('New cases start as Draft, go In review, and become Approved. Changing an approved case’s steps sends it back to Draft.'),
  },
  {
    key: 'separateReviewer',
    label: tr('Someone other than the author approves'),
    help: tr('The person who wrote a case can’t approve it. Approving needs the “Approve test cases” permission.'),
    needs: 'requireReview',
  },
  {
    key: 'approvedOnlyInRuns',
    label: tr('Only approved cases go into test runs'),
    help: tr('Drafts and cases in review are left out when a run is created. Deprecated cases are always left out.'),
    needs: 'requireReview',
  },
];

/** Project settings: how test cases must be written and reviewed, as TestRail and Zephyr set it per project. */
export function CaseRulesEditor({ api, projectKey }: { api: Api; projectKey: string }) {
  const [rules, setRules] = useState<CaseRules | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  useEffect(() => {
    api.caseRules(projectKey).then(setRules, (e) => setError(e.message));
  }, [api, projectKey]);
  if (!rules) return error ? <p className="error">{error}</p> : null;
  const toggle = async (key: keyof CaseRules) => {
    const next = { ...rules, [key]: !rules[key] };
    if (key === 'requireReview' && !next.requireReview) next.approvedOnlyInRuns = false;
    if (key === 'enforced' && !next.enforced) next.everyStepExpected = false;
    setError('');
    setSaved('');
    try {
      setRules(await api.setCaseRules(projectKey, next));
      setSaved(tr('Saved.'));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <section className="tile wide case-rules">
      <h3>Test case rules</h3>
      <p className="meta">How test cases in {projectKey} have to be written before they count, and who signs them off.</p>
      <ul className="rule-list">
        {RULES.map((r) => {
          const off = r.needs !== undefined && !rules[r.needs];
          return (
            <li key={r.key} className={off ? 'off' : ''}>
              <label>
                <input type="checkbox" checked={rules[r.key]} disabled={off} onChange={() => toggle(r.key)} />
                <span>
                  <strong>{r.label}</strong>
                  <span className="meta">{r.help}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="meta">
        Status flow: <span className="case-status draft">Draft</span> → <span className="case-status review">In review</span> →{' '}
        <span className="case-status approved">Approved</span>, and <span className="case-status deprecated">Deprecated</span> when a case is retired.
      </p>
      {saved && <p className="meta">{saved}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

const SUGGESTED: { name: string; color: string; countsAs: Exclude<ResultStatus, 'untested'> }[] = [
  { name: 'Flaky', color: '#8b5cf6', countsAs: 'retest' },
  { name: 'Expected failure', color: '#e0912f', countsAs: 'passed' },
  { name: 'Passed with errors', color: '#e8a557', countsAs: 'passed' },
  { name: 'N/A', color: '#8d939b', countsAs: 'skipped' },
  { name: 'Incomplete', color: '#c061cb', countsAs: 'retest' },
];
const BASES: Exclude<ResultStatus, 'untested'>[] = ['passed', 'failed', 'blocked', 'retest', 'skipped'];

/**
 * The project's own result statuses, as TestRail's Customizations > Result Statuses. Each counts as
 * a built-in status, so pass rates, readiness, dashboards and agents read it the same way.
 */
export function ResultStatusesEditor({ api, projectKey }: { api: Api; projectKey: string }) {
  const [list, setList] = useState<ResultStatusDef[] | null>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState('#8a6bd1');
  const [countsAs, setCountsAs] = useState<Exclude<ResultStatus, 'untested'>>('passed');
  const [error, setError] = useState('');
  const load = () => api.resultStatuses(projectKey).then(setList, (e) => setError(e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, projectKey]);
  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (!list) return error ? <p className="error">{error}</p> : null;
  const missing = SUGGESTED.filter((s) => !list.some((x) => x.name.toLowerCase() === s.name.toLowerCase()));
  return (
    <section className="tile wide result-statuses">
      <h3>Result statuses</h3>
      <p className="meta">
        Passed, Blocked, Retest, Failed and Untested are built in. Add your own, as TestRail lets you, and say which built-in status each
        counts as, so pass rates and release readiness stay right.
      </p>
      <table className="results">
        <thead>
          <tr>
            <th>Status</th>
            <th>Counts as</th>
            <th>Used</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {(['passed', 'blocked', 'retest', 'failed', 'untested'] as ResultStatus[]).map((s) => (
            <tr key={s} className="built-in">
              <td>
                <span className="status-pill" style={{ background: STATUS[s].color }}>
                  {STATUS[s].label}
                </span>
              </td>
              <td className="meta">Built in</td>
              <td />
              <td />
            </tr>
          ))}
          {list.map((st) => (
            <tr key={st.id} className={st.active ? '' : 'off'}>
              <td>
                <input
                  type="color"
                  value={st.color}
                  aria-label={`${st.name} colour`}
                  onChange={(e) => run(() => api.updateResultStatus(projectKey, st.id, { color: e.target.value }))}
                />{' '}
                <span className="status-pill" style={{ background: st.color }}>
                  {tr(st.name)}
                </span>
              </td>
              <td>
                <select
                  value={st.counts_as}
                  disabled={!!st.used}
                  title={st.used ? 'Already used in results, so this stays as it is' : undefined}
                  aria-label={`${st.name} counts as`}
                  onChange={(e) => run(() => api.updateResultStatus(projectKey, st.id, { countsAs: e.target.value }))}
                >
                  {BASES.map((b) => (
                    <option key={b} value={b}>
                      {STATUS[b].label}
                    </option>
                  ))}
                </select>
              </td>
              <td>{st.used ?? 0}</td>
              <td>
                <button className="link" onClick={() => run(() => api.updateResultStatus(projectKey, st.id, { active: !st.active }))}>
                  {st.active ? 'Turn off' : 'Turn on'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form
        className="form-row add-status"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => api.addResultStatus(projectKey, { name: name.trim(), color, countsAs })).then(() => setName(''));
        }}
      >
        <input type="color" value={color} aria-label="Colour" onChange={(e) => setColor(e.target.value)} />
        <input value={name} placeholder="New status, such as Flaky" aria-label="Status name" onChange={(e) => setName(e.target.value)} />
        <label>
          counts as{' '}
          <select value={countsAs} onChange={(e) => setCountsAs(e.target.value as typeof countsAs)}>
            {BASES.map((b) => (
              <option key={b} value={b}>
                {STATUS[b].label}
              </option>
            ))}
          </select>
        </label>
        <button className="primary" disabled={!name.trim()}>
          Add status
        </button>
      </form>
      {missing.length > 0 && (
        <p className="meta suggested">
          Common in TestRail:{' '}
          {missing.map((s) => (
            <button key={s.name} className="chip-btn" onClick={() => run(() => api.addResultStatus(projectKey, s))}>
              + {tr(s.name)} <span className="meta">({STATUS[s.countsAs].label.toLowerCase()})</span>
            </button>
          ))}
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

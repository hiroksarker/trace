import { locale, tr } from './i18n';
import { useEffect, useState } from 'react';
import type { Api, CaseReview, Charter, CharterList, Me, Milestone, PlanText, TestPlan, Tier } from './api';
import { Icon } from './icons';

/**
 * QA practice on top of test management: test plans with a QA sign-off per
 * milestone, a review of the test cases against test design rules, and
 * exploratory sessions. Rules decide; people sign off.
 */

type Page = { api: Api; projectKey: string; onOpen: (ref: string) => void };

const when = (d: string) => new Date(d).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function TierPill({ tier }: { tier: Tier }) {
  return <span className={`tier tier-${tier}`}>{tr(tier)}</span>;
}

const Ref = ({ r, onOpen }: { r: string; onOpen: (ref: string) => void }) => (
  <button className="link mono" onClick={() => onOpen(r)}>
    {r}
  </button>
);

const PLAN_FIELDS: { id: keyof PlanText; label: string }[] = [
  { id: 'scope', label: tr('Scope') },
  { id: 'approach', label: tr('Approach') },
  { id: 'environments', label: tr('Environments') },
  { id: 'entry_criteria', label: tr('Entry criteria') },
  { id: 'exit_criteria', label: tr('Exit criteria') },
  { id: 'out_of_scope', label: tr('Out of scope') },
];

const GAP_LABEL: Record<string, string> = {
  no_criteria: tr('No criteria'), criterion_untested: tr('No test'), check_missing: tr('Check missing'), failing: tr('Failing'), not_run: tr('Not run'),
  no_session: tr('No session'),
};

/** A milestone's test plan, its known gaps and the QA sign-off. */
export function TestPlans({ api, projectKey, onOpen }: Page) {
  const [milestones, setMilestones] = useState<Milestone[] | null>(null);
  const [id, setId] = useState('');
  const [p, setP] = useState<TestPlan | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [editing, setEditing] = useState<PlanText | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    api.me().then(setMe, () => setMe(null));
    api.milestones(projectKey).then((m) => {
      setMilestones(m);
      setId((m.find((x) => x.status !== 'released') ?? m[0])?.id ?? '');
    }, (e) => setError(e.message));
  }, [api, projectKey]);
  useEffect(() => {
    if (!id) return;
    setP(null);
    api.testPlan(projectKey, id).then(setP, (e) => setError(e.message));
  }, [api, projectKey, id]);
  if (error && !p) return <p className="error">{error}</p>;
  if (!milestones) return <p className="meta">Loading…</p>;
  if (!milestones.length) return <p className="meta">No milestones yet. Add one on the Milestones page, then plan its testing here.</p>;
  const act = (f: () => Promise<TestPlan>) => {
    setError('');
    f().then(setP, (e) => setError((e as Error).message));
  };
  const statusText = tr(!p ? '' : p.status === 'draft' ? 'Draft' : p.status === 'changed' ? 'Changed since sign-off' : 'Signed off');
  return (
    <div className="tm-page qa-plan">
      <div className="runs-bar">
        <label className="meta">
          Milestone{' '}
          <select value={id} onChange={(e) => setId(e.target.value)}>
            {milestones.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.status === 'released' ? ' (released)' : ''}
              </option>
            ))}
          </select>
        </label>
        <span className="spacer" />
        <span className="meta">Risk and owed checks come from the wording of each story's criteria. Nothing here calls a model.</span>
      </div>
      {!p ? (
        <p className="meta">Loading…</p>
      ) : (
        <>
          <section className="tile qa-plan-head">
            <div>
              <h3>
                Test plan for {p.release.name} <span className={`plan-status ${p.status}`}>{statusText}</span>
              </h3>
              <div className="meta">
                {p.release.target_date ? `Due ${new Date(p.release.target_date).toLocaleDateString(locale)}` : 'No due date'} ·{' '}
                {p.plan.saved && p.plan.updatedBy ? `plan edited by ${p.plan.updatedBy}` : 'suggested plan, not edited yet'}
              </div>
            </div>
            <div className="qa-numbers">
              <div>
                <b>{p.summary.items}</b>
                <span>in scope</span>
                <span className="meta">
                  {p.summary.high} high · {p.summary.medium} medium · {p.summary.low} low risk
                </span>
              </div>
              <div>
                <b>{p.summary.cases}</b>
                <span>tests</span>
                <span className="meta">
                  {p.summary.passed} passed · {p.summary.failed} failed · {p.summary.notRun} not run
                </span>
              </div>
              <div className={p.summary.gaps ? 'bad' : ''}>
                <b>{p.summary.gaps}</b>
                <span>known gaps</span>
                <span className="meta">what is not tested yet</span>
              </div>
            </div>
          </section>
          <div className="tm-cols">
            <div>
              <section className="tile">
                <h3>
                  <Icon name="warn" /> Scope and risk
                </h3>
                <table className="results qa-scope">
                  <thead>
                    <tr>
                      <th>Ticket</th>
                      <th>Risk</th>
                      <th className="num">Tests</th>
                      <th className="num">Owed checks</th>
                      <th className="num">Sessions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.items.map((i) => (
                      <tr key={i.ref}>
                        <td>
                          <Ref r={i.ref} onOpen={onOpen} /> {i.title}
                          <div className="meta">
                            {tr(i.type)} · {i.criteria} criteria{i.untestedCriteria ? `, ${i.untestedCriteria} without a test` : ''}
                          </div>
                        </td>
                        <td>
                          <TierPill tier={i.tier} />
                          <div className="meta why">{i.why.join(', ')}</div>
                        </td>
                        <td className="num">
                          {i.cases ? (
                            <>
                              {i.passed}/{i.cases} passed
                              {i.failed ? <div className="bad-text">{i.failed} failed</div> : null}
                              {i.notRun ? <div className="meta">{i.notRun} not run</div> : null}
                            </>
                          ) : (
                            <span className="bad-text">none</span>
                          )}
                        </td>
                        <td className="num">
                          {i.owed ? (
                            <span className={i.missing.length ? 'bad-text' : 'good-text'}>
                              {i.owed - i.missing.length}/{i.owed}
                            </span>
                          ) : (
                            <span className="meta">–</span>
                          )}
                        </td>
                        <td className="num">
                          {i.sessions ? `${i.sessionsDone}/${i.sessions} done` : <span className={i.tier === 'high' ? 'bad-text' : 'meta'}>none</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section className="tile">
                <h3>
                  <Icon name="critical" /> Known gaps
                </h3>
                <p className="meta">Said plainly, so nobody reads "no failures" as "tested".</p>
                <ul className="tm-list qa-gaps">
                  {p.gaps.slice(0, 40).map((g, n) => (
                    <li key={n}>
                      <span className={`gap gap-${g.kind}`}>{GAP_LABEL[g.kind] ?? g.kind}</span> <Ref r={g.ref} onOpen={onOpen} /> {g.text}
                    </li>
                  ))}
                </ul>
                {p.gaps.length > 40 && <p className="meta">and {p.gaps.length - 40} more</p>}
                {!p.gaps.length && <p className="meta">No known gaps in what the rules can see.</p>}
              </section>
              <section className="tile">
                <div className="tm-title">
                  <h3>Plan</h3>
                  <span className="spacer" />
                  {!editing && <button onClick={() => setEditing({ ...p.plan })}>Edit plan</button>}
                </div>
                {editing ? (
                  <form
                    className="qa-plan-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      act(() => api.saveTestPlan(projectKey, id, editing));
                      setEditing(null);
                    }}
                  >
                    {PLAN_FIELDS.map((f) => (
                      <label key={f.id}>
                        {f.label}
                        <textarea rows={2} value={editing[f.id]} onChange={(e) => setEditing({ ...editing, [f.id]: e.target.value })} />
                      </label>
                    ))}
                    <div className="actions">
                      <button className="primary">Save plan</button>
                      <button type="button" onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <dl className="qa-plan-text">
                    {PLAN_FIELDS.map((f) => (
                      <div key={f.id}>
                        <dt>{f.label}</dt>
                        <dd>{p.plan[f.id] || <span className="meta">Nothing yet.</span>}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </section>
            </div>
            <div>
              <section className="tile">
                <h3>
                  <Icon name="check" /> Sign-off checklist
                </h3>
                <ul className="qa-checklist">
                  {p.checklist.map((c) => (
                    <li key={c.id} className={c.ok ? 'ok' : 'no'}>
                      <span className="mark">{c.ok ? '✓' : '✗'}</span>
                      <div>
                        {c.label}
                        <div className="meta">{c.detail}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
              <section className="tile qa-signoff">
                <h3>
                  <Icon name="shield" /> QA sign-off
                </h3>
                {p.signoff ? (
                  <>
                    <p>
                      <b>Signed off by {p.signoff.name}</b> <span className="meta">{when(p.signoff.at)}</span>
                    </p>
                    <blockquote>{p.signoff.note}</blockquote>
                    {p.signoff.unmet.length > 0 && (
                      <>
                        <h4 className="meta">Signed off with these open</h4>
                        <ul className="tm-list">
                          {p.signoff.unmet.map((u) => (
                            <li key={u}>{u}</li>
                          ))}
                        </ul>
                      </>
                    )}
                    {p.signoff.resultsSince > 0 && (
                      <p className="warn-box">
                        {p.signoff.resultsSince} result{p.signoff.resultsSince === 1 ? ' was' : 's were'} recorded after the sign-off. Check them
                        and sign off again.
                      </p>
                    )}
                    <button onClick={() => act(() => api.withdrawSignOff(projectKey, id))}>Withdraw sign-off</button>
                  </>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      act(() => api.signOff(projectKey, id, note));
                      setNote('');
                    }}
                  >
                    <p className="meta">
                      The milestone is a draft until a QA engineer signs it off. Say what you checked; unmet checklist items are kept with your
                      sign-off. Agents cannot sign off.
                    </p>
                    <textarea
                      rows={4}
                      value={note}
                      placeholder="What I checked, and what I accept as a risk"
                      onChange={(e) => setNote(e.target.value)}
                    />
                    <div className="actions">
                      <button className="primary" disabled={note.trim().length < 10}>
                        Sign off{me ? ` as ${me.account.name}` : ''}
                      </button>
                    </div>
                  </form>
                )}
                {error && <p className="error">{error}</p>}
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const FINDING_TITLE: Record<string, string> = {
  no_steps: tr('No steps'), no_expected: tr('No expected result'), vague_expected: tr('Vague result'), shown_only: tr('Only "is shown"'),
  two_outcomes: tr('Two outcomes'), no_state_checked: tr('Nothing saved is checked'),
};

/** The test cases checked against test design rules: weak cases, near duplicates and the checks criteria owe. */
export function CaseReviewPage({ api, projectKey, onOpen }: Page) {
  const [r, setR] = useState<CaseReview | null>(null);
  const [error, setError] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(true);
  useEffect(() => {
    api.caseReview(projectKey).then(setR, (e) => setError(e.message));
  }, [api, projectKey]);
  if (error) return <p className="error">{error}</p>;
  if (!r) return <p className="meta">Loading…</p>;
  const s = r.summary;
  return (
    <div className="tm-page qa-review">
      <section className="tile qa-numbers wide">
        <div>
          <b>{s.cases}</b>
          <span>cases checked</span>
          <span className="meta">{s.clean} with no finding</span>
        </div>
        <div className={s.errors ? 'bad' : ''}>
          <b>{s.errors}</b>
          <span>can't fail</span>
          <span className="meta">would pass whatever the app does</span>
        </div>
        <div className={s.warnings ? 'warn' : ''}>
          <b>{s.warnings}</b>
          <span>weak</span>
          <span className="meta">check less than they should</span>
        </div>
        <div className={s.duplicates ? 'warn' : ''}>
          <b>{s.duplicates}</b>
          <span>near duplicates</span>
        </div>
        <div className={s.missingChecks ? 'bad' : ''}>
          <b>
            {s.owedChecks - s.missingChecks}/{s.owedChecks}
          </b>
          <span>owed checks made</span>
          <span className="meta">from the criteria's wording</span>
        </div>
      </section>
      <div className="tm-cols">
        <div>
          <section className="tile">
            <h3>
              <Icon name="warn" /> Cases to fix
            </h3>
            <table className="results qa-findings">
              <tbody>
                {r.weak.map((c) => (
                  <tr key={c.ref}>
                    <td className="mono id">{c.ref}</td>
                    <td>
                      <b>{c.title}</b>
                      <div className="meta">{c.feature || tr('(No feature)')}</div>
                      {c.findings.map((f) => (
                        <div key={f.code} className={`finding ${f.severity}`}>
                          <span className="finding-tag">{FINDING_TITLE[f.code] ?? f.code}</span> {f.message}
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!r.weak.length && <p className="meta">Every case has steps and a result that can fail.</p>}
          </section>
          <section className="tile">
            <h3>Near duplicates</h3>
            <ul className="tm-list">
              {r.duplicates.map((d) => (
                <li key={`${d.a.ref}${d.b.ref}`}>
                  <span className="mono">{d.a.ref}</span> {d.a.title} <span className="meta">and</span> <span className="mono">{d.b.ref}</span> {d.b.title}{' '}
                  <span className="badge">{Math.round(d.score * 100)}% alike</span>
                </li>
              ))}
            </ul>
            {!r.duplicates.length && <p className="meta">No two cases say nearly the same thing.</p>}
          </section>
        </div>
        <section className="tile">
          <div className="tm-title">
            <h3>Checks the criteria owe</h3>
            <span className="spacer" />
            <label className="meta">
              <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Missing only
            </label>
          </div>
          <p className="meta">
            A limit needs a value below, at and above it; a role rule needs the screen and the API; a submit needs a double submit and a retry.
          </p>
          {r.owed.map((i) => {
            const criteria = i.criteria
              .map((c) => ({ ...c, checks: c.checks.filter((k) => !onlyMissing || !k.coveredBy) }))
              .filter((c) => c.checks.length);
            if (!criteria.length) return null;
            return (
              <div key={i.ref} className="qa-owed">
                <h4>
                  <Ref r={i.ref} onOpen={onOpen} /> {i.title} <TierPill tier={i.tier} />
                </h4>
                {criteria.map((c) => (
                  <div key={c.criterion} className="qa-owed-crit">
                    <div className="crit">“{c.criterion}”</div>
                    <ul>
                      {c.checks.map((k) => (
                        <li key={k.check} className={k.coveredBy ? 'ok' : 'no'}>
                          <span className="mark">{k.coveredBy ? '✓' : '✗'}</span> {k.label}{' '}
                          {k.coveredBy ? <span className="mono meta">{k.coveredBy}</span> : <span className="meta">no case</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            );
          })}
          {!r.owed.length && <p className="meta">No criterion names a limit, role, submit or other rule with checks to owe.</p>}
        </section>
      </div>
    </div>
  );
}

const STATUS_LABEL: Record<Charter['status'], string> = { planned: tr('Planned'), in_progress: tr('In progress'), done: tr('Done') };

function minutes(c: Charter) {
  if (!c.startedAt) return null;
  const end = c.endedAt ? new Date(c.endedAt) : new Date();
  return Math.max(1, Math.round((+end - +new Date(c.startedAt)) / 60000));
}

/** Exploratory sessions: charters a person runs in a time box, with notes. They never count as coverage. */
export function ChartersPage({ api, projectKey, onOpen }: Page) {
  const [list, setList] = useState<CharterList | null>(null);
  const [open, setOpen] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const load = () =>
    api.charters(projectKey).then((l) => {
      setList(l);
      setOpen((o) => o || l.sessions.find((s) => s.status === 'in_progress')?.id || '');
    }, (e) => setError(e.message));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, projectKey]);
  if (!list) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;
  const update = (id: string, body: Parameters<Api['updateCharter']>[1]) => {
    setError('');
    api.updateCharter(id, body).then(load, (e) => setError((e as Error).message));
  };
  const s = list.summary;
  const groups = new Map<string, CharterList['suggestions']>();
  for (const x of list.suggestions) groups.set(x.itemRef, [...(groups.get(x.itemRef) ?? []), x]);
  return (
    <div className="tm-page qa-charters">
      <section className="tile qa-numbers wide">
        <div>
          <b>{s.planned}</b>
          <span>planned</span>
        </div>
        <div>
          <b>{s.inProgress}</b>
          <span>in progress</span>
        </div>
        <div>
          <b>{s.done}</b>
          <span>done</span>
        </div>
        <div>
          <b>{s.minutes}</b>
          <span>minutes explored</span>
        </div>
        <p className="meta note">
          A charter says what to explore, with what, to discover what. A person runs it in a time box and writes down what they found.
          Sessions find the problems scripts miss, so they never count as test coverage.
        </p>
      </section>
      {error && <p className="error">{error}</p>}
      <div className="tm-cols">
        <section className="tile">
          <h3>
            <Icon name="search" /> Sessions
          </h3>
          {list.sessions.map((c) => {
            const isOpen = open === c.id;
            const text = notes[c.id] ?? c.notes;
            const mins = minutes(c);
            return (
              <div key={c.id} className={`charter ${c.status} ${isOpen ? 'open' : ''}`}>
                <button className="charter-head" onClick={() => setOpen(isOpen ? '' : c.id)}>
                  <span className={`charter-status ${c.status}`}>{STATUS_LABEL[c.status]}</span>
                  <b>{c.title}</b>
                  <span className="meta">
                    {c.tester?.name ?? 'Unassigned'} · {mins ? `${mins} of ${c.timeBox} min` : `${c.timeBox} min box`}
                  </span>
                </button>
                <p className="charter-line">
                  Explore <b>{c.explore}</b> with <b>{c.with}</b> to discover <b>{c.discover}</b>.
                </p>
                {isOpen && (
                  <div className="charter-body">
                    {c.itemRef && (
                      <p className="meta">
                        For <Ref r={c.itemRef} onOpen={onOpen} /> {c.itemTitle}
                        {c.milestone ? ` · milestone ${c.milestone}` : ''}
                      </p>
                    )}
                    <h4>Setup</h4>
                    <p>{c.setup}</p>
                    <h4>Ideas</h4>
                    <ul>
                      {c.ideas.map((i) => (
                        <li key={i}>{i}</li>
                      ))}
                    </ul>
                    <h4>Notes and findings</h4>
                    <textarea
                      rows={4}
                      value={text}
                      placeholder="What you tried, what you saw, bugs filed, questions for the product owner"
                      onChange={(e) => setNotes({ ...notes, [c.id]: e.target.value })}
                    />
                    <div className="actions">
                      {c.status === 'planned' && (
                        <button className="primary" onClick={() => update(c.id, { status: 'in_progress', notes: text })}>
                          Start session
                        </button>
                      )}
                      {c.status === 'in_progress' && (
                        <button className="primary" disabled={!text.trim()} onClick={() => update(c.id, { status: 'done', notes: text })}>
                          Finish session
                        </button>
                      )}
                      <button disabled={text === c.notes} onClick={() => update(c.id, { notes: text })}>
                        Save notes
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {!list.sessions.length && <p className="meta">No sessions yet. Plan one from the suggestions.</p>}
        </section>
        <section className="tile">
          <h3>
            <Icon name="sparkle" /> Suggested from the stories' risk
          </h3>
          {[...groups].map(([ref, xs]) => (
            <div key={ref} className="qa-suggest">
              <h4>
                <Ref r={ref} onOpen={onOpen} /> {xs[0].itemTitle} <TierPill tier={xs[0].tier} />
              </h4>
              <ul className="tm-list">
                {xs.map((x) => (
                  <li key={x.kind}>
                    <div className="tm-title">
                      <div>
                        <b>{x.title}</b> <span className="meta">{x.timeBox} min</span>
                        <div className="meta">Because: {x.why}</div>
                      </div>
                      <span className="spacer" />
                      <button
                        onClick={() =>
                          api.createCharter(projectKey, { kind: x.kind, itemRef: x.itemRef }).then((c) => {
                            setOpen(c.id);
                            load();
                          }, (e) => setError((e as Error).message))
                        }
                      >
                        Plan
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {!list.suggestions.length && <p className="meta">Every open story has the sessions its risk suggests.</p>}
        </section>
      </div>
    </div>
  );
}

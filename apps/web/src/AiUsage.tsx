import { locale, tr } from './i18n';
import { Fragment, useEffect, useState } from 'react';
import type { AiUsage, AiUsageFeature, AiUsageNumbers, Api } from './api';
import { REJECT_REASONS } from './RejectDraft';

/**
 * How Trace's own AI does in this project, measured by what people did with its work rather than by
 * another model's opinion of it: kept as written, changed first, or turned down and why.
 */

const FEATURE: Record<string, string> = {
  draft_tests: tr('Test drafts from a story'),
  design_tests: tr('Tests from requirements'),
  assist_reply: tr('Suggested replies'),
  assist_status: tr('Status updates'),
  assist_summary: tr('Comment summaries'),
  assist_improve: tr('Clearer descriptions'),
  plan_work: tr('Plan drafts: work'),
  plan_docs: tr('Plan drafts: wiki'),
  plan_tests: tr('Plan drafts: tests'),
  triage: tr('Failure triage'),
  release_brief: tr('Release brief'),
  release_summary: tr('Release summary'),
  code_summary: tr('Code summary'),
  commit_match: tr('Commit matching'),
  browser_steps: tr('Browser step rewrites'),
  app_journeys: tr('Tests from exploring an app'),
  docs_summary: tr('Wiki summaries'),
};
/** Features whose work a person keeps or turns down; the others have nothing to accept. */
const DECIDED = /^(draft_tests|design_tests|assist_|plan_)/;

const FAILED: Record<string, string> = {
  refused: tr('the model declined'),
  cut_off: tr('the answer was cut off'),
  unreadable: tr('the answer did not fit, twice'),
  key_rejected: tr('the API key was rejected'),
  bad_request: tr('the request was refused'),
  rate_limited: tr('the key was rate limited'),
  unavailable: tr('the model could not be reached'),
};

const COMPARED: Record<NonNullable<AiUsageFeature['comparison']>, string> = {
  better: tr('People keep more of the newest version’s work than of the one before it.'),
  worse: tr('People keep less of the newest version’s work than of the one before it.'),
  no_clear_difference: tr('No clear difference between the newest version and the one before it.'),
  too_few: tr('Too few decisions to compare versions yet.'),
};

const secs = (ms: number | null) => (tr(ms === null ? '—' : ms < 950 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`));
const count = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}k` : n.toLocaleString(locale));
const pct = (v: number) => `${Math.round(v * 100)}%`;
const total = (n: AiUsageNumbers) => n.decisions.unchanged + n.decisions.edited + n.decisions.rejected;
const reasonLabel = (r: string) => tr(REJECT_REASONS.find((x) => x.reason === r)?.label ?? 'No reason given');

/** What people did with the work, as one bar; the words next to it say the same. */
function Kept({ n, min, none }: { n: AiUsageNumbers; min: number; none: string }) {
  const all = total(n);
  if (!all || !n.kept) return <span className="meta">{none}</span>;
  const { unchanged, edited, rejected } = n.decisions;
  return (
    <div className="aiu-kept">
      <span className="aiu-kept-line">
        <b>{pct(n.kept.value)}</b>
        <span className="meta">
          {all < min ? `of only ${all}` : `of ${all}`}, likely {pct(n.kept.low)} to {pct(n.kept.high)}
        </span>
      </span>
      <span className="aiu-bar" role="img" aria-label={`${unchanged} kept as written, ${edited} changed first, ${rejected} turned down`}>
        {unchanged > 0 && <i className="as-is" style={{ flexGrow: unchanged }} title={`${unchanged} kept as written`} />}
        {edited > 0 && <i className="edited" style={{ flexGrow: edited }} title={`${edited} changed first`} />}
        {rejected > 0 && <i className="rejected" style={{ flexGrow: rejected }} title={`${rejected} turned down`} />}
      </span>
      <span className="meta">{unchanged} as written · {edited} changed · {rejected} turned down</span>
    </div>
  );
}

export function AiUsageReport({ api, projectKey, onOpen }: { api: Api; projectKey: string; onOpen: (ref: string) => void }) {
  const [days, setDays] = useState(30);
  const [usage, setUsage] = useState<AiUsage | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setError('');
    api.aiUsage(projectKey, days).then((u) => live && setUsage(u), (e) => live && setError(e.message));
    return () => void (live = false);
  }, [api, projectKey, days]);

  if (error) return <p className="error">{error}</p>;
  if (!usage) return <p className="meta">Loading…</p>;
  const sum = (f: (n: AiUsageNumbers) => number) => usage.features.reduce((a, x) => a + f(x), 0);
  const calls = sum((n) => n.calls);
  const failed = sum((n) => n.failed);

  return (
    <div className="aiq">
      <header className="aiq-head">
        <p className="meta aiq-lede">
          What people did with the drafts and texts Trace's AI wrote in this project, how long it took and what it used. Requests are
          logged without their words. The share people keep is the score: no model marks its own work.
        </p>
        <label className="aiu-days">
          Period
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </label>
      </header>
      {!usage.features.length ? (
        <section className="tile aiq-empty">
          <h3>No AI requests in this period</h3>
          <p>Draft tests on a story, or suggest a reply on a ticket, and the result shows here. An admin turns AI on in Apps, on Claude's page.</p>
        </section>
      ) : (
        <>
          <section className="tile wide"><div className="aiq-tiles">
            <div className="aiq-tile"><span className="aiq-tile-label">Requests</span><b>{count(calls)}</b><span className="meta">{sum((n) => n.retried)} asked twice, because the answer did not fit</span></div>
            <div className="aiq-tile"><span className="aiq-tile-label">Failed</span><b>{count(failed)}</b><span className="meta">{pct(failed / calls)} of requests</span></div>
            <div className="aiq-tile"><span className="aiq-tile-label">Tokens</span><b>{count(sum((n) => n.inputTokens + n.outputTokens))}</b><span className="meta">{count(sum((n) => n.inputTokens))} sent, {count(sum((n) => n.outputTokens))} received</span></div>
            <div className="aiq-tile"><span className="aiq-tile-label">Hidden from the model</span><b>{count(sum((n) => n.hidden))}</b><span className="meta">secrets, card numbers and email addresses</span></div>
          </div></section>

          <section className="tile wide">
            <h3>By feature</h3>
            <div className="table-scroll">
              <table className="aiu-table">
                <thead>
                  <tr>
                    <th>Feature</th>
                    <th>Kept by people</th>
                    <th className="num">Requests</th>
                    <th className="num">Usual time</th>
                    <th className="num">Slowest 5%</th>
                    <th className="num">Tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.features.map((f) => (
                    <Fragment key={f.feature}>
                      <tr>
                        <td>
                          <button className="link" aria-expanded={open === f.feature} onClick={() => setOpen(open === f.feature ? null : f.feature)}>
                            {FEATURE[f.feature] ?? f.feature}
                          </button>
                          {f.failed > 0 && <span className="aiq-chip aiu-failed">{f.failed} failed</span>}
                        </td>
                        <td><Kept n={f} min={usage.minDecisions} none={DECIDED.test(f.feature) ? 'Nothing decided yet' : 'Not scored: there is nothing to accept or turn down'} /></td>
                        <td className="num">{count(f.calls)}</td>
                        <td className="num">{secs(f.p50Ms)}</td>
                        <td className="num">{secs(f.p95Ms)}</td>
                        <td className="num">{count(f.inputTokens + f.outputTokens)}</td>
                      </tr>
                      {open === f.feature && (
                        <tr className="aiu-more">
                          <td colSpan={6}><Details f={f} min={usage.minDecisions} /></td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {usage.rejections.length > 0 && (
            <section className="tile wide">
              <h3>Turned down lately</h3>
              <p className="meta">The latest of these, with their reasons, and a few accepted cases go to the model as examples when it next drafts tests in this project.</p>
              <ul className="aiu-rejections">
                {usage.rejections.map((r, i) => (
                  <li key={i}>
                    <span className="aiq-chip">{reasonLabel(r.reason)}</span>
                    <span>{r.title}{r.note && <span className="meta"> “{r.note}”</span>}</span>
                    <button className="link mono" onClick={() => onOpen(r.item)}>{r.item}</button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Details({ f, min }: { f: AiUsageFeature; min: number }) {
  const list = (rows: { label: string; count: number }[]) => rows.map((r) => `${r.label} (${r.count})`).join(', ');
  return (
    <div className="aiu-details">
      {f.reasons.length > 0 && <p><b>Why people turned it down:</b> {list(f.reasons.map((r) => ({ label: reasonLabel(r.reason), count: r.count })))}</p>}
      {f.errors.length > 0 && <p><b>Why requests failed:</b> {list(f.errors.map((e) => ({ label: FAILED[e.error] ?? e.error, count: e.count })))}</p>}
      <table className="aiu-table">
        <thead>
          <tr><th>Instructions and model</th><th>Kept by people</th><th className="num">Requests</th><th className="num">Usual time</th></tr>
        </thead>
        <tbody>
          {f.versions.map((v) => (
            <tr key={`${v.promptVersion}-${v.model}`}>
              <td><span className="mono">{v.promptVersion}</span> · {v.model}<br /><span className="meta">since {new Date(v.since).toLocaleDateString(locale, { month: 'short', day: 'numeric' })}</span></td>
              <td><Kept n={v} min={min} none={DECIDED.test(f.feature) ? 'Nothing decided yet' : '—'} /></td>
              <td className="num">{count(v.calls)}</td>
              <td className="num">{secs(v.p50Ms)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="meta">
        {f.comparison && DECIDED.test(f.feature) ? `${COMPARED[f.comparison]} ` : ''}The code on the left changes whenever Trace's instructions for this feature do.
      </p>
    </div>
  );
}

import { locale, tr } from '../i18n';
import { useCallback, useEffect, useState } from 'react';
import type { AiSettings, Api, CoverageGaps, Readiness, ReleaseBrief } from '../api';
import { Meter, ScoreRing } from '../ui';

const LEVEL = { high: tr('High'), medium: tr('Medium'), low: tr('Low') } as const;

function Brief({ brief }: { brief: ReleaseBrief }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={`brief ${brief.verdict}`}>
      <div className="brief-head">
        <span className="verdict">{brief.verdict === 'go' ? 'Go' : 'No-go'}</span>
        <span className="meta">
          {brief.score}/100 · written by {brief.writtenBy}
          {brief.aiWritten ? ` with ${brief.model}` : ' from rules'} · {new Date(brief.writtenAt).toLocaleString(locale)}
        </span>
        <span className="spacer" />
        <button
          onClick={async () => {
            await navigator.clipboard?.writeText(brief.markdown).catch(() => undefined);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? 'Copied' : 'Copy as Markdown'}
        </button>
      </div>
      <p className="headline">{brief.headline}</p>
      {brief.risks.length > 0 && (
        <table className="results compact risks">
          <tbody>
            {brief.risks.map((r) => (
              <tr key={r.title}>
                <td className={`level ${r.level}`}>
                  <i /> {LEVEL[r.level]}
                </td>
                <td>
                  <b>{r.title}</b>
                  <div className="meta">{r.evidence}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {brief.mustFix.length > 0 && (
        <p>
          <b>Must fix:</b> <span className="mono">{brief.mustFix.join(', ')}</span>
        </p>
      )}
      <p>
        <b>Next:</b> {brief.recommendation}
      </p>
    </div>
  );
}

/** Whether the release is fit to ship: its score, the go or no-go brief and what no test covers. */
export function ReadinessTab({ api, projectKey, releaseId, canManage, onOpen }: {
  api: Api; projectKey: string; releaseId: string; canManage: boolean; onOpen: (ref: string) => void;
}) {
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [brief, setBrief] = useState<ReleaseBrief | null>(null);
  const [gaps, setGaps] = useState<CoverageGaps | null>(null);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [drafted, setDrafted] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    const [r, g] = await Promise.all([api.readiness(releaseId), api.gaps(projectKey, releaseId)]);
    setReadiness(r);
    setGaps(g);
    setBrief(await api.brief(releaseId).catch(() => null));
  }, [api, projectKey, releaseId]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
    api.aiSettings().then(setAi, () => setAi(null));
  }, [load]);

  const write = async (useAi: boolean) => {
    setBusy(useAi ? 'ai' : 'rules');
    setError('');
    try {
      setBrief(await api.writeBrief(releaseId, useAi));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const draft = async (ref: string) => {
    setBusy(ref);
    try {
      const out = await api.draftTests(ref);
      setDrafted((d) => ({ ...d, [ref]: out.drafts.length }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="release-view">
      {readiness && (
        <section className="tile rp-ready">
          <ScoreRing score={readiness.score} verdict={readiness.verdict} />
          <div>
            <span className={`pill ${readiness.verdict}`}>{readiness.verdict === 'go' ? 'Go' : 'No-go'}</span>
            <ul className="plain">{readiness.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
          <div className="rp-meters">
            <Meter label="Coverage" value={readiness.coverage} />
            <Meter label="Tests passing" value={readiness.passRate} />
            <Meter label="Bug health" value={readiness.defectHealth} />
          </div>
        </section>
      )}
      {error && <p className="error">{error}</p>}

      <section className="tile">
        <h3>Go or no-go brief</h3>
        <div className="actions">
          <button disabled={!!busy || !canManage} onClick={() => write(false)}>
            {busy === 'rules' ? 'Writing…' : brief ? 'Write again' : 'Write brief'}
          </button>
          <button
            disabled={!!busy || !canManage || !ai?.configured}
            title={ai?.configured ? `Uses your workspace's ${ai.model}` : 'An admin adds a Claude key under AI settings'}
            onClick={() => write(true)}
          >
            {busy === 'ai' ? 'Asking Claude…' : 'Write with AI'}
          </button>
          <span className="meta">The verdict always comes from the readiness rules; AI only writes the explanation.</span>
        </div>
        {brief ? <Brief brief={brief} /> : <p className="meta">No brief yet for this release.</p>}
      </section>

      {gaps && (
        <div className="dash">
          <section className="tile wide">
            <h3>
              Acceptance criteria with no test{' '}
              <span className="badge">{gaps.uncoveredStories.reduce((n, s) => n + s.criteria.length, 0)}</span>
            </h3>
            {!gaps.uncoveredStories.length && <p className="meta">Every criterion in this release has a test.</p>}
            {gaps.uncoveredStories.map((s) => (
              <div key={s.ref} className="gap-story">
                <div className="gap-head">
                  <button className="link mono" onClick={() => onOpen(s.ref)}>
                    {s.ref}
                  </button>{' '}
                  <b>{s.title}</b>
                  <span className="spacer" />
                  {drafted[s.ref] !== undefined ? (
                    <button className="link" onClick={() => onOpen(s.ref)}>
                      {drafted[s.ref]} drafts waiting for review
                    </button>
                  ) : (
                    <button disabled={!ai?.configured || !!busy} onClick={() => draft(s.ref)}>
                      {busy === s.ref ? 'Drafting…' : 'Draft tests with AI'}
                    </button>
                  )}
                </div>
                <ul className="criteria">
                  {s.criteria.map((c) => (
                    <li key={c.id}>{c.text}</li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
          <section className="tile">
            <h3>
              Changed code with no tests <span className="badge">{gaps.untestedCode.length}</span>
            </h3>
            <p className="meta">Folders changed in the last 30 days where no test's file or name relates to the change.</p>
            <ul className="plain">
              {gaps.untestedCode.map((a) => (
                <li key={a.area}>
                  <span className="mono">{a.area}/</span> <span className="meta">· {a.commits} {a.commits === 1 ? 'commit' : 'commits'}</span>
                  <div className="meta mono">{a.files.join(', ')}</div>
                </li>
              ))}
            </ul>
          </section>
          <section className="tile">
            <h3>
              Stories with no acceptance criteria <span className="badge">{gaps.storiesWithoutCriteria.length}</span>
            </h3>
            <ul className="plain">
              {gaps.storiesWithoutCriteria.map((s) => (
                <li key={s.ref}>
                  <button className="link mono" onClick={() => onOpen(s.ref)}>
                    {s.ref}
                  </button>{' '}
                  {s.title}
                </li>
              ))}
            </ul>
            <h3>
              Tests not run in 30 days <span className="badge">{gaps.staleTests.length}</span>
            </h3>
            <ul className="plain">
              {gaps.staleTests.slice(0, 8).map((t) => (
                <li key={t.ref}>
                  <span className="mono">{t.ref}</span> {t.title}{' '}
                  <span className="meta">· {t.lastRun ? `last ${new Date(t.lastRun).toLocaleDateString(locale)}` : 'never run'}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}

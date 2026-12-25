import { tr } from './i18n';
import { useEffect, useState } from 'react';
import type { AiSettings, Api, CodeSummary, ItemLink } from './api';
import { Icon } from './icons';

const LEVEL = { high: tr('High risk'), medium: tr('Medium risk'), low: tr('Low risk') } as const;
const CHECK = {
  addressed: { label: tr('Addressed'), icon: 'check' },
  unclear: { label: tr('Unclear'), icon: 'open' },
  not_seen: { label: tr('Not seen'), icon: 'warn' },
} as const;

const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 60) return tr(`${Math.max(1, m)}m ago`);
  if (m < 60 * 24) return tr(`${Math.round(m / 60)}h ago`);
  return tr(`${Math.round(m / 1440)}d ago`);
};

/** The item panel's code summary: what the linked commits and pull requests changed. */
export function CodeSection({
  api,
  itemRef,
  links,
  ai,
  onOpen,
}: {
  api: Api;
  itemRef: string;
  links: ItemLink[];
  ai: AiSettings | null;
  onOpen?: (ref: string) => void;
}) {
  const [summary, setSummary] = useState<CodeSummary | null>(null);
  const [busy, setBusy] = useState<'' | 'rules' | 'ai'>('');
  const [error, setError] = useState('');

  useEffect(() => {
    setSummary(null);
    api.codeSummary(itemRef).then(setSummary, () => setSummary(null)); // 404 until summarised
  }, [api, itemRef, links.length]);

  const write = async (useAi: boolean) => {
    setBusy(useAi ? 'ai' : 'rules');
    setError('');
    try {
      setSummary(await api.summarizeCode(itemRef, useAi));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const aiReady = ai?.serverReady && ai.configured;
  // Branches, builds and deployments sit in the Development panel; the summary reads commits and PRs.
  const code = links.filter((l) => l.kind === 'commit' || l.kind === 'pull_request');

  return (
    <>
      {code.length > 0 && <h4>What the code changed</h4>}
      {code.length > 0 && (
        <div className="actions code-actions">
          <button disabled={!!busy} onClick={() => write(false)}>
            {busy === 'rules' ? 'Reading…' : summary ? 'Summarise again' : 'Summarise changes'}
          </button>
          <button
            className="ai-button"
            disabled={!!busy || !aiReady}
            title={aiReady ? `Uses your workspace's ${ai?.model}` : 'An admin adds a Claude key under AI settings'}
            onClick={() => write(true)}
          >
            <Icon name="sparkle" /> {busy === 'ai' ? 'Asking Claude…' : 'Summarise with AI'}
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {summary && <SummaryCard summary={summary} />}
    </>
  );
}

function SummaryCard({ summary: s }: { summary: CodeSummary }) {
  return (
    <div className={`code-summary ${s.level}`}>
      <div className="code-head">
        <span className={`level ${s.level}`}>
          <i /> {LEVEL[s.level]}
        </span>
        {s.aiWritten && <span className="badge ai">AI</span>}
        <span className="spacer" />
        <span className="meta">
          {n(s.counts.commits, 'commit')} · {n(s.counts.pullRequests, 'PR')} · {n(s.counts.files, 'file')}
        </span>
      </div>
      {s.outdated && <p className="meta warn-line">New code was linked since this summary. Summarise again to include it.</p>}
      <p className="code-text">{s.summary}</p>
      {s.areas.length > 0 && (
        <div className="areas">
          {s.areas.slice(0, 6).map((a) => (
            <span key={a.name} className="label" title={`${a.files} files`}>
              {a.name} · {a.files}
            </span>
          ))}
        </div>
      )}
      {s.risks.length > 0 && (
        <>
          <h5>What could break</h5>
          <ul className="code-risks">
            {s.risks.map((r) => (
              <li key={r.title}>
                <span className={`level ${r.level}`}>
                  <i />
                </span>
                <div>
                  <b>{r.title}</b>
                  <div className="meta mono-ish">{r.evidence}</div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {s.criteriaCheck.length > 0 && (
        <>
          <h5>Acceptance criteria against the code</h5>
          <ul className="criteria-check">
            {s.criteriaCheck.map((c) => (
              <li key={c.criterion} className={c.status}>
                <span className="check-state">
                  <Icon name={CHECK[c.status].icon} /> {CHECK[c.status].label}
                </span>
                <div>
                  {c.criterion}
                  <div className="meta">{c.note}</div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {s.testsToRun.length > 0 && (
        <>
          <h5>Tests to run</h5>
          <ul className="code-tests">
            {s.testsToRun.map((t) => (
              <li key={t.ref}>
                <span className="mono">{t.ref}</span> {t.title}
                <div className="meta">{t.reasons[0]}</div>
              </li>
            ))}
          </ul>
        </>
      )}
      {s.testIdeas.length > 0 && (
        <>
          <h5>Tests worth adding</h5>
          <ul className="code-tests">
            {s.testIdeas.map((t) => (
              <li key={t.title}>
                <Icon name="plus" /> {t.title}
                <div className="meta">{t.why}</div>
              </li>
            ))}
          </ul>
        </>
      )}
      {!s.aiWritten && s.untestedCriteria.length > 0 && (
        <p className="meta">No test covers: {s.untestedCriteria.map((c) => `“${c}”`).join(', ')}.</p>
      )}
      <p className="meta">
        {s.aiWritten ? `Written by ${s.writtenBy} with ${s.model}` : `From rules, by ${s.writtenBy}`} · {ago(s.writtenAt)}
        {s.aiWritten && ' · from commit messages and file names, not diffs'}
        
      </p>
    </div>
  );
}

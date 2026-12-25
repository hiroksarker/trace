import { useState } from 'react';
import type { Api, TestPicks as Picks } from './api';

const EXAMPLE = 'git diff --name-only origin/main';

/** Paste the files a change touches; Trace ranks the tests to run first. */
export function TestPicks({ api, projectKey, onRun }: { api: Api; projectKey: string; onRun: (ref: string) => void }) {
  const [text, setText] = useState('');
  const [result, setResult] = useState<Picks | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const files = text.split('\n').map((l) => l.trim()).filter(Boolean);

  const pick = async () => {
    setBusy(true);
    setError('');
    try {
      setResult(await api.pickTests(projectKey, files));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const max = Math.max(1, ...(result?.picks.map((p) => p.score) ?? []));
  return (
    <section className="tile picks">
      <h3>Pick tests for a change</h3>
      <p className="meta">
        Paste the files a pull request changes (from <span className="mono">{EXAMPLE}</span>). Trace ranks the tests most
        likely to catch a regression, from changed test files, files that changed with a story before, tests that
        failed after earlier changes to these files, and shared words.
      </p>
      <textarea
        rows={4}
        className="mono"
        placeholder={'src/payments/charge.ts\nsrc/checkout/CardForm.tsx'}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="actions">
        <button className="primary" disabled={!files.length || busy} onClick={pick}>
          {busy ? 'Ranking…' : `Pick tests for ${files.length} ${files.length === 1 ? 'file' : 'files'}`}
        </button>
        {result && result.picks.length > 0 && (
          <button
            onClick={async () => {
              try {
                const run = await api.startRun(projectKey, `Picked for ${files.length} changed files`, result.picks.map((p) => p.ref));
                onRun(run.ref);
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Start a run with these {result.picks.length}
          </button>
        )}
        {result && (
          <span className="meta">
            {result.picks.length} of {result.totalCases} tests picked
          </span>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {result && (
        <>
          <table className="results compact">
            <thead>
              <tr>
                <th>Test</th>
                <th>Score</th>
                <th>Why</th>
              </tr>
            </thead>
            <tbody>
              {result.picks.map((p) => (
                <tr key={p.ref}>
                  <td>
                    <span className="mono">{p.ref}</span> {p.title}
                    {p.automationKey && <div className="meta mono">{p.automationKey}</div>}
                  </td>
                  <td className="score-cell">
                    <b>{p.score}</b>
                    <div className="scorebar">
                      <div style={{ width: `${(p.score / max) * 100}%` }} />
                    </div>
                  </td>
                  <td>
                    <ul className="reasons">
                      {p.reasons.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.unmatchedFiles.length > 0 && (
            <p className="meta">
              No test relates to: <span className="mono">{result.unmatchedFiles.join(', ')}</span>. These may need new
              tests.
            </p>
          )}
        </>
      )}
    </section>
  );
}

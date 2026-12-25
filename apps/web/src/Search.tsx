import { tr } from './i18n';
import { useEffect, useState } from 'react';
import type { Api, SavedQuery, SearchHit } from './api';

const EXAMPLES = [
  'type = bug AND status != done ORDER BY severity DESC',
  'type = story AND coverage != full',
  'assignee = me AND status in (todo, in_progress)',
  'claimed = true',
  tr('state = "Ready for QA" ORDER BY priority DESC'),
  'component = Payments AND status != done',
  'subtask = true AND status != done',
  'text ~ "checkout" AND updated >= -7d',
];

const COVERAGE: Record<string, string> = { none: tr('No tests'), partial: tr('Partly tested'), full: tr('Fully tested') };

/** TQL search, like Jira's issue search: type a query, save it, share it. */
export function Search({ api, initial, onOpen }: { api: Api; initial: string; onOpen: (ref: string) => void }) {
  const [query, setQuery] = useState(initial);
  const [result, setResult] = useState<{ total: number; items: SearchHit[] } | null>(null);
  const [saved, setSaved] = useState<SavedQuery[]>([]);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [shared, setShared] = useState(true);

  const run = async (q = query) => {
    try {
      setResult(await api.search(q));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const loadSaved = () => api.savedQueries().then(setSaved).catch(() => {});

  useEffect(() => {
    setQuery(initial);
    run(initial);
    loadSaved();
  }, [api, initial]);

  return (
    <div className="search">
      <form
        className="query-row"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <input
          className="tql"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="type = bug AND status != done ORDER BY priority DESC"
          aria-label="Query"
          spellCheck={false}
        />
        <button>Search</button>
      </form>
      {error && <p className="error">{error}</p>}

      <div className="chips">
        <span className="meta">Try:</span>
        {EXAMPLES.map((ex) => (
          <button key={ex} className="chip" onClick={() => (setQuery(ex), run(ex))}>
            {ex}
          </button>
        ))}
      </div>
      {saved.length > 0 && (
        <div className="chips">
          <span className="meta">Saved:</span>
          {saved.map((s) => (
            <button key={s.id} className="chip saved" title={s.query} onClick={() => (setQuery(s.query), run(s.query))}>
              {s.name}
              {s.shared ? '' : ' (private)'}
            </button>
          ))}
        </div>
      )}

      {result && (
        <>
          <div className="result-head">
            <strong>
              {result.total} {result.total === 1 ? 'item' : 'items'}
            </strong>
            <form
              className="save"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.saveQuery(name.trim(), query, shared);
                  setName('');
                  loadSaved();
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
            >
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this query" aria-label="Query name" />
              <label>
                <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Share with team
              </label>
              <button disabled={!name.trim() || !query.trim()}>Save</button>
            </form>
          </div>
          <table className="results">
            <thead>
              <tr>
                <th>Key</th>
                <th>Type</th>
                <th>Title</th>
                <th>Status</th>
                <th>Components</th>
                <th>Priority</th>
                <th>Assignee</th>
                <th>Release</th>
                <th>Tests</th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((i) => (
                <tr key={i.ref} onClick={() => onOpen(i.ref)}>
                  <td className="mono">{i.ref}</td>
                  <td>{tr(i.issue_type ?? i.type)}{i.severity ? ` · ${i.severity}` : ''}</td>
                  <td>
                    {i.title}
                    {i.claimed_by && <div className="meta claimed">claimed by {i.claimed_by}</div>}
                  </td>
                  <td>{tr(i.state ?? i.status.replace('_', ' '))}</td>
                  <td>{i.components?.length ? i.components.join(', ') : '—'}</td>
                  <td>{i.priority}</td>
                  <td>{i.assignee ?? '—'}</td>
                  <td>{i.release ?? '—'}</td>
                  <td>{i.coverage ? <span className={`cov ${i.coverage}`}>{COVERAGE[i.coverage]}</span> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

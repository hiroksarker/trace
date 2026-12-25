import { tr } from './i18n';
import { useEffect, useState } from 'react';
import type { Api, IssueType, WorkItem } from './api';
import { Icon } from './icons';

type Base = WorkItem['type'];

interface Row {
  id?: string;
  name: string;
  base: Base;
  subtask: boolean;
  /** Sits above epics, such as Initiative. */
  top?: boolean;
  items: number;
  /** Set when the row is removed: the type its items move to. */
  removed?: boolean;
  moveTo?: string;
}

const BASES: { id: Base; label: string }[] = [
  { id: 'epic', label: tr('Epic') },
  { id: 'story', label: tr('Story') },
  { id: 'task', label: tr('Task') },
  { id: 'bug', label: tr('Bug') },
];

/**
 * Edits a project's own issue types, like Jira's: names, order, the built-in type each is
 * based on, and whether it's a subtask type. The base drives readiness, AI test drafts and
 * agents; the name is what people pick and see.
 */
export function IssueTypesEditor({ api, projectKey }: { api: Api; projectKey: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [saved, setSaved] = useState<IssueType[]>([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const reset = (types: IssueType[]) => {
    setSaved(types);
    setRows(types.map((t) => ({ id: t.id, name: t.name, base: t.base, subtask: t.subtask, top: !!t.top, items: t.items })));
  };
  useEffect(() => {
    api.issueTypes(projectKey).then(reset, (e) => setError(e.message));
  }, [api, projectKey]);
  if (!rows) return error ? <p className="error">{error}</p> : null;

  const live = rows.filter((r) => !r.removed);
  const patch = (i: number, p: Partial<Row>) => (setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r))), setNote(''));
  const swap = (i: number, j: number) => {
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    setRows(next);
  };
  const dirty =
    rows.some((r) => r.removed || !r.id) ||
    live.length !== saved.length ||
    live.some((r, i) => r.id !== saved[i]?.id || r.name !== saved[i].name || r.base !== saved[i].base || r.subtask !== saved[i].subtask || !!r.top !== !!saved[i].top);
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const moves = Object.fromEntries(rows.filter((r) => r.removed && r.id && r.moveTo).map((r) => [r.id!, r.moveTo!]));
      reset(
        await api.setIssueTypes(
          projectKey,
          live.map(({ id, name, base, subtask, top }) => ({ ...(id ? { id } : {}), name, base, subtask, top: base === 'epic' && !!top })),
          moves,
        ),
      );
      setNote(tr('Saved. New items can use these types.'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="tile wide workflow issue-types">
      <h3>Issue types</h3>
      <p className="meta">
        Your types, such as QA Subtask or Customer Ask. Each one is based on Epic, Story, Task or Bug, which readiness, AI test
        drafts and agents use. Subtask types sit under a story or task and show on its panel. Search with{' '}
        <span className="mono">issuetype = "QA Subtask"</span> or <span className="mono">subtask = true</span>.
      </p>
      <div className="wf-rows">
        {rows.map((r, i) =>
          r.removed ? (
            <div key={r.id ?? i} className="wf-row removed">
              <span className="wf-name gone">{tr(r.name)}</span>
              <span className="meta">
                removed{r.items > 0 && ', its '}
                {r.items > 0 && (
                  <>
                    {r.items} item(s) become{' '}
                    <select value={r.moveTo ?? ''} onChange={(e) => patch(i, { moveTo: e.target.value })}>
                      <option value="" disabled>
                        pick a type
                      </option>
                      {live.map((l) => (
                        <option key={l.id ?? l.name} value={l.id ?? l.name}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </span>
              <span className="spacer" />
              <button className="link" onClick={() => patch(i, { removed: false, moveTo: undefined })}>
                Undo
              </button>
            </div>
          ) : (
            <div key={r.id ?? `new-${i}`} className="wf-row">
              <span className={`type-badge ${r.base}`} aria-hidden>
                <Icon name={r.base} />
              </span>
              <input className="wf-name" value={r.name} maxLength={60} aria-label="Issue type name" onChange={(e) => patch(i, { name: e.target.value })} />
              <select value={r.base} aria-label="Based on" onChange={(e) => patch(i, { base: e.target.value as Base, subtask: e.target.value === 'epic' ? false : r.subtask })}>
                {BASES.map((b) => (
                  <option key={b.id} value={b.id}>
                    based on {b.label}
                  </option>
                ))}
              </select>
              <label className="it-sub" title="Items of a subtask type sit under a story or task">
                <input type="checkbox" checked={r.subtask} disabled={r.base === 'epic'} onChange={(e) => patch(i, { subtask: e.target.checked })} />
                Subtask
              </label>
              {r.base === 'epic' && (
                <label className="it-sub" title="Holds epics, as Jira's Initiative does">
                  <input type="checkbox" checked={!!r.top} onChange={(e) => patch(i, { top: e.target.checked })} />
                  Above epics
                </label>
              )}
              <span className="meta wf-count">{r.id ? `${r.items} item${r.items === 1 ? '' : 's'}` : 'new'}</span>
              <span className="spacer" />
              <button className="icon-btn" disabled={i === 0} onClick={() => swap(i, i - 1)} aria-label="Move up">
                ↑
              </button>
              <button className="icon-btn" disabled={i === rows.length - 1} onClick={() => swap(i, i + 1)} aria-label="Move down">
                ↓
              </button>
              <button
                className="link danger"
                disabled={live.length === 1}
                onClick={() => (r.id ? patch(i, { removed: true }) : setRows(rows.filter((_, j) => j !== i)))}
              >
                Remove
              </button>
            </div>
          ),
        )}
      </div>
      <div className="actions">
        <button onClick={() => setRows([...rows, { name: 'New subtask type', base: 'task', subtask: true, items: 0 }])}>Add a type</button>
        <span className="spacer" />
        {dirty && (
          <button onClick={() => reset(saved)} disabled={busy}>
            Cancel
          </button>
        )}
        <button className="primary" disabled={!dirty || busy} onClick={save}>
          {busy ? 'Saving…' : 'Save issue types'}
        </button>
      </div>
      {note && <p className="meta ok">{note}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

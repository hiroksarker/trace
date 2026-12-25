import { tr } from './i18n';
import { useEffect, useState } from 'react';
import { STATUSES, type Api, type ItemDetail } from './api';
import { Avatar, PriorityIcon } from './ticket/bits';

const stateOf = (r: { state: string | null; status: string }) => tr(r.state ?? STATUSES.find((s) => s.id === r.status)?.label ?? r.status);
const TYPE_ICON: Record<string, string> = { epic: '⚡', story: '▣', task: '☑', bug: '●' };

/** A ticket's key, which opens it. */
const RefLink = ({ item, onOpen }: { item: string; onOpen: (ref: string) => void }) => (
  <button className="link mono" onClick={() => onOpen(item)}>{item}</button>
);

/**
 * An epic's child work items, as Jira's "Child issues": each story, task or bug with its status,
 * its subtasks done and the bugs still open in it, so the epic's whole lifecycle reads in one list.
 */
export function ChildWork({ item, onOpen }: { item: ItemDetail; onOpen: (ref: string) => void }) {
  const kids = item.children ?? [];
  if (item.type !== 'epic') return null;
  const done = kids.filter((k) => k.status === 'done').length;
  const subs = kids.reduce((n, k) => n + k.subtasks_total, 0);
  const subsDone = kids.reduce((n, k) => n + k.subtasks_done, 0);
  const bugs = kids.reduce((n, k) => n + k.open_bugs, 0);
  return (
    <div className="child-work">
      <h4>
        Child work items <span className="meta">{done} of {kids.length} done</span>
      </h4>
      {kids.length > 0 && (
        <>
          <div className="sub-bar" role="img" aria-label={`${done} of ${kids.length} done`}>
            <span style={{ width: `${(100 * done) / kids.length}%` }} />
          </div>
          <p className="meta rollup">
            {subsDone} of {subs} subtasks done · <span className={bugs ? 'bad' : ''}>{bugs} open bug{bugs === 1 ? '' : 's'}</span>
          </p>
          <ul className="sub-list child-list">
            {kids.map((k) => (
              <li key={k.ref} className={k.status === 'done' ? 'done' : ''}>
                <span className={`type-ico t-${k.type}`} title={k.issue_type ?? k.type}>{TYPE_ICON[k.type]}</span>
                <RefLink item={k.ref} onOpen={onOpen} />
                <span className="sub-title">{k.title}</span>
                {k.subtasks_total > 0 && <span className="meta" title="Subtasks done">☑ {k.subtasks_done}/{k.subtasks_total}</span>}
                {k.open_bugs > 0 && <span className="bug-count" title="Open bugs found in it">● {k.open_bugs}</span>}
                <span className={`sub-state stage-${k.status}`}>{stateOf(k)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {kids.length === 0 && <p className="meta">No stories, tasks or bugs under this epic yet.</p>}
    </div>
  );
}

/** Bugs found in a story or task during its lifecycle: filed under it, or linked as "found in". */
export function BugsFound({ item, onOpen }: { item: ItemDetail; onOpen: (ref: string) => void }) {
  const bugs = item.bugs ?? [];
  if (item.type === 'bug' || item.type === 'epic' || bugs.length === 0) return null;
  const open = bugs.filter((b) => b.status !== 'done').length;
  return (
    <div className="bugs-found">
      <h4>
        Bugs found <span className="meta">{open} open of {bugs.length}</span>
      </h4>
      <ul className="sub-list">
        {bugs.map((b) => (
          <li key={b.ref} className={b.status === 'done' ? 'done' : ''}>
            <span className="type-ico t-bug">●</span>
            <RefLink item={b.ref} onOpen={onOpen} />
            <span className="sub-title">{b.title}</span>
            {b.severity && <span className={`sev sev-${b.severity}`}>{tr(b.severity)}</span>}
            <span className={`sub-state stage-${b.status}`}>{stateOf(b)}</span>
            {b.assignee && <span className="meta sub-who">{b.assignee}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Jira's "Linked work items": blocks, is blocked by, relates to, duplicates, has bug... */
export function LinkedItems({ api, item, canEdit, adding, setAdding, onOpen, onChanged }: {
  api: Api; item: ItemDetail; canEdit: boolean; adding: boolean; setAdding: (on: boolean) => void; onOpen: (ref: string) => void; onChanged: () => void;
}) {
  const [labels, setLabels] = useState<string[]>([]);
  const [label, setLabel] = useState('blocks');
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    api.linkTypes().then((l) => setLabels(l.map((x) => x.label)), () => setLabels([]));
  }, [api]);
  const links = item.issue_links ?? [];
  const groups = [...new Set(links.map((l) => l.label))];
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="linked-items">
      <h4>
        Linked work items
        {canEdit && (
          <button className="link add-link" onClick={() => setAdding(!adding)}>
            {adding ? 'Cancel' : '+ Link'}
          </button>
        )}
      </h4>
      {adding && (
        <form
          className="link-add"
          onSubmit={(e) => {
            e.preventDefault();
            act(async () => {
              await api.addLink(item.ref, label, other.trim());
              setOther('');
              setAdding(false);
            });
          }}
        >
          <span className="mono">{item.ref}</span>
          <select value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Link type">
            {labels.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
          <input value={other} placeholder="SHOP-12" onChange={(e) => setOther(e.target.value.toUpperCase())} aria-label="Work item to link" />
          <button className="primary" disabled={busy || !/^[A-Z][A-Z0-9]{1,9}-\d+$/.test(other.trim())}>
            Link
          </button>
        </form>
      )}
      {links.length === 0 && !adding && <p className="meta">Nothing linked. Link items that block this one, duplicates, or bugs it caused.</p>}
      {groups.map((g) => (
        <div key={g} className="link-group">
          <div className="link-label">{g}</div>
          <ul className="sub-list">
            {links
              .filter((l) => l.label === g)
              .map((l) => (
                <li key={l.id} className={l.status === 'done' ? 'done' : ''}>
                  <span className={`type-ico t-${l.type}`} title={l.issue_type ?? l.type}>{TYPE_ICON[l.type]}</span>
                  <RefLink item={l.ref} onOpen={onOpen} />
                  <span className="sub-title">{l.title}</span>
                  <PriorityIcon id={l.priority} />
                  <Avatar name={l.assignee} size={22} />
                  <span className={`sub-state stage-${l.status}`}>{stateOf(l)}</span>
                  {canEdit && <button className="icon-btn" aria-label={`Remove link to ${l.ref}`} disabled={busy} onClick={() => act(() => api.removeLink(item.ref, l.id))}>
                    ×
                  </button>}
                </li>
              ))}
          </ul>
        </div>
      ))}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

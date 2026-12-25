import { tr } from '../i18n';
import { useState } from 'react';
import type { IssueType, ItemDetail, WorkflowState } from '../api';
import { Avatar, PRIORITIES, PriorityIcon, Section, StatusPick, type TicketEnv } from './bits';

/** Jira's Subtasks table: how much is done, and each one's priority, points, person and status, changed in place. */
export function Subtasks({ env, item, types, workflow, adding, setAdding }: {
  env: TicketEnv; item: ItemDetail; types: IssueType[]; workflow: WorkflowState[]; adding: boolean; setAdding: (on: boolean) => void;
}) {
  const { api, itemRef, run, busy } = env;
  const [title, setTitle] = useState('');
  const kinds = types.filter((t) => t.subtask);
  const [kind, setKind] = useState('');
  const subs = item.subtasks;
  if (item.subtask || item.type === 'epic' || !kinds.length || (!subs.length && !adding)) return null;
  const done = subs.filter((s) => s.status === 'done').length;
  const percent = subs.length ? Math.round((100 * done) / subs.length) : 0;
  const sized = subs.some((s) => s.story_points != null);
  return (
    <Section
      id="subtasks" title="Subtasks" count={subs.length || undefined}
      actions={env.canEdit && <button className="ghost icon-only" aria-label="Add a subtask" title="Add a subtask" onClick={() => setAdding(!adding)}>+</button>}
    >
      {subs.length > 0 && (
        <>
          <div className="tk-progress">
            <div className="sub-bar" role="img" aria-label={`${done} of ${subs.length} subtasks done`}><span style={{ width: `${percent}%` }} /></div>
            <span className="meta">{percent}% Done</span>
          </div>
          <div className="tk-table-wrap">
            <table className="tk-table">
              <thead><tr><th>Work</th><th>Priority</th>{sized && <th>Story points</th>}<th>Assignee</th><th>Status</th></tr></thead>
              <tbody>
                {subs.map((s) => (
                  <tr key={s.ref} className={s.status === 'done' ? 'done' : ''}>
                    <td>
                      <button className="link mono" onClick={() => env.onOpenItem(s.ref)}>{s.ref}</button>{' '}
                      <button className="tk-sub-title" title={`${tr(s.issue_type)}: ${s.title}`} onClick={() => env.onOpenItem(s.ref)}>{s.title}</button>
                    </td>
                    <td>
                      <span className="tk-inline">
                        <PriorityIcon id={s.priority ?? 'none'} />
                        <select aria-label={`Priority of ${s.ref}`} value={s.priority ?? 'none'} disabled={!env.canEdit || busy} onChange={(e) => void run(() => api.patchItem(s.ref, { priority: e.target.value }))}>
                          {PRIORITIES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                        </select>
                      </span>
                    </td>
                    {sized && <td>{s.story_points ?? '–'}</td>}
                    <td>
                      <span className="tk-inline">
                        <Avatar name={s.assignee} size={22} />
                        <select aria-label={`Assignee of ${s.ref}`} value={s.assignee_id ?? ''} disabled={!env.canEdit || busy} onChange={(e) => void run(() => api.setPeople(s.ref, { assigneeId: e.target.value || null }))}>
                          <option value="">Unassigned</option>
                          {s.assignee_id && !env.members.some((m) => m.id === s.assignee_id) && <option value={s.assignee_id}>{s.assignee ?? 'Former member'}</option>}
                          {env.members.map((m) => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
                        </select>
                      </span>
                    </td>
                    <td>
                      <StatusPick workflow={workflow} typeId={s.item_type_id} value={s.state_id} stage={s.status} label={`Status of ${s.ref}`} disabled={busy} onPick={(id) => void run(() => api.setState(s.ref, id))} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {adding && (
        <form
          className="sub-add"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => api.createItem(env.projectKey, { issueType: kind || kinds[0].id, title: title.trim(), parentRef: itemRef }))) setTitle('');
          }}
        >
          <input autoFocus value={title} maxLength={300} placeholder="What needs to be done?" aria-label="New subtask title" onChange={(e) => setTitle(e.target.value)} />
          {kinds.length > 1 && (
            <select value={kind} aria-label="Subtask type" onChange={(e) => setKind(e.target.value)}>
              {kinds.map((t) => <option key={t.id} value={t.id}>{tr(t.name)}</option>)}
            </select>
          )}
          <button className="primary" disabled={busy || !title.trim()}>Create</button>
          <button type="button" className="ghost" onClick={() => setAdding(false)}>Close</button>
        </form>
      )}
    </Section>
  );
}

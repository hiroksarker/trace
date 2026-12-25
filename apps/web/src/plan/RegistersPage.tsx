import { locale, tr } from '../i18n';
import { useCallback, useEffect, useState } from 'react';
import { can, type Api, type Member, type PlanRecord, type Project, type RecordKind } from '../api';
import { Icon } from '../icons';
import { ItemSearch } from '../ItemSearch';
import { IMPACT, levelOf, PROBABILITY, type Field, REGISTERS, registerOf, say, strategies, toDetails } from './registers';
import { date, Dialog, plural } from './shared';

/** The registers: risks, change requests, stakeholders, suppliers, decisions, assumptions and lessons. */
export function Registers({ api, project, kind, onKind, onOpen, refresh }: {
  api: Api;
  project: Project;
  kind: RecordKind;
  onKind: (k: RecordKind) => void;
  onOpen: (ref: string) => void;
  refresh: number;
}) {
  const key = project.key;
  const canEdit = can(project, 'edit_items');
  const [records, setRecords] = useState<PlanRecord[] | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [cell, setCell] = useState<{ p: number; i: number } | null>(null);
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(() => api.planRecords(key).then(setRecords, (e) => setError((e as Error).message)), [api, key]);
  useEffect(() => void load(), [load, project, refresh]);
  useEffect(() => {
    api.members().then(setMembers, () => setMembers([]));
  }, [api]);

  if (!records) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;
  const register = registerOf(kind);
  const over = Object.keys(register.statuses).slice(kind === 'risk' ? 1 : -1);
  const isOver = (r: PlanRecord) => (kind === 'change' ? r.status === 'rejected' || r.status === 'done' : (kind === 'risk' || kind === 'stakeholder' || kind === 'supplier') && over.includes(r.status));
  const all = records.filter((r) => r.kind === kind);
  const past = all.filter(isOver);
  const list = all.filter((r) => (closed || !isOver(r)) && (!cell || (r.details.probability === cell.p && r.details.impact === cell.i)));
  const current = records.find((r) => r.id === editing);

  return (
    <div className="tm-page plan registers">
      <div className="reg-tabs" role="tablist" aria-label="Registers">
        {/* Someone who can only read isn't told whether there are stakeholders. */}
        {REGISTERS.filter((r) => r.kind !== 'stakeholder' || canEdit).map((r) => (
          <button key={r.kind} role="tab" aria-selected={kind === r.kind} className={kind === r.kind ? 'on' : ''} onClick={() => (onKind(r.kind), setCell(null))}>
            {r.name} <span className="meta">{records.filter((x) => x.kind === r.kind).length}</span>
          </button>
        ))}
      </div>
      <div className="plan-head">
        <p className="meta">{register.about}</p>
        {canEdit && <div className="plan-actions"><button className="primary" onClick={() => setEditing('new')}><Icon name="plus" /> Add {register.one}</button></div>}
      </div>
      {error && <p className="error">{error}</p>}
      <div className={kind === 'risk' && all.length > 0 ? 'reg-risks' : ''}>
        {kind === 'risk' && all.length > 0 && <RiskMap risks={all.filter((r) => r.status === 'open')} cell={cell} onCell={setCell} />}
        <section className="tile reg-list">
          {!all.length ? (
            <p className="meta">Nothing here yet.{canEdit ? ` Add the first ${register.one}, or ask for drafts under Project plan.` : ''}</p>
          ) : (
            <div className="reg-scroll">
              <table className="results">
                <thead>
                  <tr>
                    <th>Key</th><th>{register.one[0].toUpperCase() + register.one.slice(1)}</th>
                    {kind === 'risk' && <th>Score</th>}
                    {kind === 'risk' && <th>Response</th>}
                    {kind === 'change' && <th>Effect</th>}
                    {kind === 'stakeholder' && <th>Engagement</th>}
                    <th>Status</th><th>Owner</th><th>{kind === 'risk' ? 'Work and tests' : 'Work'}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.id} onClick={() => setEditing(r.id)}>
                      <td><button className="link mono" onClick={() => setEditing(r.id)}>{r.label}</button></td>
                      <td className="reg-title">
                        {r.title}
                        {r.review_on && <span className={r.overdue ? 'reg-late' : 'meta'}>{r.overdue ? 'Review was due' : 'Review'} {date(r.review_on)}</span>}
                      </td>
                      {kind === 'risk' && <td>{r.score ? <span className={`tier tier-${r.level}`}>{r.score} {r.level}</span> : <span className="meta">Not scored</span>}</td>}
                      {kind === 'risk' && <td>{say(kind, r.details, 'strategy') || <span className="meta">None yet</span>}</td>}
                      {kind === 'change' && <td><Effect r={r} /></td>}
                      {kind === 'stakeholder' && <td>{say(kind, r.details, 'engagement') || <span className="meta">Not said</span>}{r.details.wanted && r.details.wanted !== r.details.engagement ? <span className="meta">needs {say(kind, r.details, 'wanted').toLowerCase()}</span> : null}</td>}
                      <td><span className={`reg-status ${r.status}`}>{register.statuses[r.status] ?? r.status}</span></td>
                      <td>{r.owner ?? <span className="meta">Nobody</span>}</td>
                      <td><Work r={r} tests={kind === 'risk'} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!list.length && <p className="meta">Nothing matches.</p>}
            </div>
          )}
          {past.length > 0 && <button className="link" onClick={() => setClosed(!closed)}>{closed ? 'Hide' : 'Show'} {past.length} closed</button>}
          {cell && <button className="link" onClick={() => setCell(null)}>Show every risk</button>}
        </section>
      </div>
      {editing && (editing === 'new' || current) && (
        <RecordDialog
          key={editing} api={api} project={project} kind={kind} record={current ?? null} members={members} onOpen={onOpen}
          onClose={() => setEditing(null)} onChanged={load}
        />
      )}
    </div>
  );
}

const Effect = ({ r }: { r: PlanRecord }) => {
  const days = Number(r.details.scheduleDays ?? 0);
  const cost = r.details.costImpact;
  const parts = [days ? `${days > 0 ? '+' : ''}${plural(days, 'day')}` : '', tr(cost !== undefined ? `${Number(cost) > 0 ? '+' : ''}${Number(cost).toLocaleString(locale)} cost` : r.costHidden ? 'has a cost' : '')].filter(Boolean);
  return parts.length ? <>{parts.join(', ')}</> : <span className="meta">None given</span>;
};

const Work = ({ r, tests }: { r: PlanRecord; tests: boolean }) => {
  if (!r.items.length) return <span className="meta">None yet</span>;
  const done = r.items.filter((i) => i.status === 'done').length;
  return (
    <>
      {done} of {r.items.length} done
      {tests && <span className={r.tests.failed ? 'reg-late' : 'meta'}>{!r.tests.total ? 'no tests' : r.tests.failed ? `${plural(r.tests.failed, 'test')} failing` : `${r.tests.passed} of ${plural(r.tests.total, 'test')} passed`}</span>}
    </>
  );
};

/** Probability against impact. A square with risks in it narrows the list to them. */
function RiskMap({ risks, cell, onCell }: { risks: PlanRecord[]; cell: { p: number; i: number } | null; onCell: (c: { p: number; i: number } | null) => void }) {
  const unscored = risks.filter((r) => !r.score).length;
  return (
    <section className="tile risk-map">
      <h3>Risk map</h3>
      <div className="risk-grid" role="group" aria-label="Open risks by how likely they are and how much they matter">
        {[5, 4, 3, 2, 1].map((p) => (
          <div key={p} className="risk-line">
            <span className="risk-axis">{PROBABILITY[p - 1][1].slice(2)}</span>
            {[1, 2, 3, 4, 5].map((i) => {
              const n = risks.filter((r) => r.details.probability === p && r.details.impact === i).length;
              const on = cell?.p === p && cell.i === i;
              const label = `${plural(n, 'risk')}: ${PROBABILITY[p - 1][1].slice(2)}, ${IMPACT[i - 1][1].slice(2)}`;
              return (
                <button key={i} type="button" className={`${levelOf(p * i)}${on ? ' on' : ''}`} disabled={!n} aria-pressed={on} aria-label={label} title={label} onClick={() => onCell(on ? null : { p, i })}>
                  {n || ''}
                </button>
              );
            })}
          </div>
        ))}
        <div className="risk-line foot"><span className="risk-axis" />{IMPACT.map(([v, l]) => <span key={v}>{l.slice(2)}</span>)}</div>
      </div>
      <p className="meta">Up is likelier, right matters more. Open risks only.{unscored > 0 ? ` ${plural(unscored, 'risk has', 'risks have')} no score yet.` : ''}</p>
    </section>
  );
}

function RecordDialog({ api, project, kind, record, members, onOpen, onClose, onChanged }: {
  api: Api;
  project: Project;
  kind: RecordKind;
  record: PlanRecord | null;
  members: Member[];
  onOpen: (ref: string) => void;
  onClose: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const key = project.key;
  const register = registerOf(kind);
  const canEdit = can(project, 'edit_items');
  const canManage = can(project, 'manage_plan');
  // What was approved stays what was approved: only the owner, dates and work move after an answer.
  const answered = kind === 'change' && !!record && record.status !== 'proposed';
  const locked = !canEdit || answered;
  const [title, setTitle] = useState(record?.title ?? '');
  const [description, setDescription] = useState(record?.description ?? '');
  const [status, setStatus] = useState(record?.status ?? '');
  const [owner, setOwner] = useState(record?.owner_id ?? '');
  const [review, setReview] = useState(record?.review_on ?? '');
  const [form, setForm] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(record?.details ?? {}).map(([k, v]) => [k, String(v)])));
  const [items, setItems] = useState(record?.items.map((i) => i.ref) ?? []);
  const [note, setNote] = useState('');
  const [task, setTask] = useState('');
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (work: () => Promise<unknown>, close = true) => {
    setBusy(true);
    setError('');
    try {
      await work();
      await onChanged();
      if (close) return onClose();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const save = () => run(() => {
    const details = toDetails(kind, form, record?.details);
    const common = { ownerId: owner || null, reviewOn: review || null, items };
    if (!record) return api.createRecord(key, { kind, title, description, details, ...common });
    return api.updateRecord(key, record.id, {
      ...common, ...(answered ? {} : { title, description, ...(Object.keys(details).length ? { details } : {}) }), ...(status !== record.status ? { status } : {}),
    });
  });
  const statuses = Object.entries(register.statuses).filter(([s]) => kind !== 'change' || s === record?.status || (s === 'done' && record?.status === 'approved'));
  const set = (name: string, value: string) => setForm((f) => ({ ...f, [name]: value, ...(name === 'type' && kind === 'risk' ? { strategy: '' } : {}) }));

  const input = (f: Field) => {
    const options = f.name === 'strategy' ? strategies(form.type) : f.options;
    const common = { value: form[f.name] ?? '', disabled: locked, onChange: (e: { target: { value: string } }) => set(f.name, e.target.value) };
    return (
      <label key={f.name}>
        {f.label}
        {options ? (
          <select {...common}><option value="">Not chosen</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        ) : f.type === 'long' ? <textarea rows={2} maxLength={2000} placeholder={f.placeholder} {...common} />
          : <input type={f.type === 'number' ? 'number' : 'text'} step={f.type === 'number' ? 'any' : undefined} maxLength={200} placeholder={f.placeholder} {...common} />}
      </label>
    );
  };
  const fields = register.fields.filter((f) => !f.money || canManage);
  const rows: Field[][] = [];
  for (const f of fields) {
    const last = rows[rows.length - 1];
    if (f.half && last?.length === 1 && last[0].half) last.push(f);
    else rows.push([f]);
  }

  return (
    <Dialog wide title={record ? `${register.one[0].toUpperCase()}${register.one.slice(1)} ${record.label}` : tr(register.one === tr('assumption') ? 'Add an assumption' : `Add a ${register.one}`)} onClose={onClose} onSubmit={() => canEdit && save()}>
      {answered && (
        <p className={`reg-answer ${record!.status}`}>
          <b>{record!.status === 'rejected' ? 'Rejected' : 'Approved'}</b> by {record!.decided_by} on {date(record!.decided_at)}: {record!.decision_note}
        </p>
      )}
      <label>{kind === 'stakeholder' ? 'Person or group' : 'Title'}<input autoFocus={!record} required disabled={locked} value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} /></label>
      {rows.map((r) => (r.length > 1 ? <div key={r[0].name} className="row">{r.map(input)}</div> : input(r[0])))}
      {record?.costHidden && <p className="meta">This change has a cost. People who manage the plan can see it.</p>}
      <label>More about it<textarea rows={2} disabled={locked} maxLength={10000} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <div className="row">
        <label>
          Owner
          <select value={owner} disabled={!canEdit} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Nobody</option>
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <label>Look at it again on<input type="date" disabled={!canEdit} value={review} onChange={(e) => setReview(e.target.value)} /></label>
        {record && (
          <label>
            Status
            <select value={status} disabled={!canEdit} onChange={(e) => setStatus(e.target.value)}>{statuses.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </label>
        )}
      </div>

      {(canEdit || items.length > 0) && (
        <div className="reg-work">
          <b>Work that carries it out</b>
          <ul>
            {items.map((ref) => (
              <li key={ref}>
                <button type="button" className="link mono" onClick={() => (onClose(), onOpen(ref))}>{ref}</button>
                <span>{record?.items.find((i) => i.ref === ref)?.title}</span>
                {canEdit && <button type="button" className="link" aria-label={`Unlink ${ref}`} onClick={() => setItems(items.filter((x) => x !== ref))}><Icon name="close" /></button>}
              </li>
            ))}
          </ul>
          {canEdit && <ItemSearch api={api} projectKey={key} exclude={items} onPick={(r) => setItems([...items, r])} clearOnPick placeholder="Link a ticket…" label="Link a ticket" />}
          {record && canEdit && can(project, 'create_items') && (kind !== 'change' || record.status === 'approved') && (
            <span className="reg-new-work">
              <input
                value={task} maxLength={300} placeholder="Or write a new task" aria-label="New task" onChange={(e) => setTask(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), task.trim() && !busy && create())}
              />
              <button type="button" disabled={busy || !task.trim()} onClick={create}>Create task</button>
            </span>
          )}
          {kind === 'risk' && record && record.items.length > 0 && <p className="meta">{record.tests.total ? `${record.tests.passed} of ${plural(record.tests.total, 'test')} on this work passed${record.tests.failed ? `, ${record.tests.failed} failed` : ''}.` : 'This work has no tests, so nothing shows that the response holds.'}</p>}
        </div>
      )}

      {kind === 'change' && record?.status === 'proposed' && canManage && (
        <div className="reg-decide">
          <label>Your answer, and why<input value={note} maxLength={2000} placeholder="Worth a week for the summer sale" onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} /></label>
          <div>
            <button type="button" className="primary" disabled={busy || !note.trim()} onClick={() => run(() => api.decideChange(key, record.id, true, note))}>Approve</button>
            <button type="button" disabled={busy || !note.trim()} onClick={() => run(() => api.decideChange(key, record.id, false, note))}>Reject</button>
            <span className="meta">An answer can’t be changed later.</span>
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <div className="modal-actions">
        {record && canEdit && !answered && (removing
          ? <button type="button" className="danger" disabled={busy} onClick={() => run(() => api.removeRecord(key, record.id))}>Yes, delete {record.label}</button>
          : <button type="button" onClick={() => setRemoving(true)}>Delete</button>)}
        <span className="spacer" />
        <button type="button" onClick={onClose}>{canEdit ? 'Cancel' : 'Close'}</button>
        {canEdit && <button className="primary" disabled={busy || !title.trim()}>{record ? 'Save' : 'Add'}</button>}
      </div>
    </Dialog>
  );

  function create() {
    void run(async () => {
      const made = await api.recordWork(key, record!.id, task.trim());
      // Links picked but not saved yet stay in the form.
      setItems((mine) => [...new Set([...mine, ...made.items.map((i) => i.ref).filter((r) => !record!.items.some((i) => i.ref === r))])]);
      setTask('');
    }, false);
  }
}

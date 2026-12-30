import { tr } from '../i18n';
import { type ReactNode, useState } from 'react';
import type { Component, CustomField, IssueType, ItemDetail, Project, TicketActivity } from '../api';
import { POINT_SCALE } from '../Backlog';
import { ItemSearch } from '../ItemSearch';
import { Icon } from '../icons';
import { ago } from '../Notifications';
import { Avatar, PRIORITIES, PriorityIcon, Section, type TicketEnv } from './bits';
import { duration, fullTime } from './format';

interface Field { id: string; label: string; node: ReactNode }

/** The right side of a ticket: pinned fields, details, more fields and automation, as in Jira. */
export function Details({ env, item, activity, project, fields, types, components, development, children }: {
  env: TicketEnv; item: ItemDetail; activity: TicketActivity; project: Project | null; fields: CustomField[]; types: IssueType[]; components: Component[];
  /** The Development panel, which sits between the details and the rest. */
  development: ReactNode;
  children?: ReactNode;
}) {
  const { api, itemRef, run, canEdit, busy } = env;
  const off = !canEdit || busy;
  const patch = (change: Parameters<typeof api.patchItem>[1]) => void run(() => api.patchItem(itemRef, change));
  const person = (id: string, label: string, value: string | null | undefined, name: string | null | undefined, save: (id: string | null) => void, none = tr('Unassigned')): Field => ({
    id, label, node: <PersonPick env={env} label={label} value={value} name={name} none={none} onPick={save} />,
  });

  const sprints = (project?.sprints ?? []).filter((s) => s.state !== 'closed' || s.id === item.sprint_id);
  const releases = (project?.releases ?? []).filter((r) => !r.archived || r.id === item.release_id);
  const points = [...new Set([...POINT_SCALE, ...(item.story_points != null ? [item.story_points] : [])])].sort((a, b) => a - b);

  const all: Field[] = [
    ...(item.subtask ? [] : [{
      id: 'sprint', label: tr('Sprint'), node: (
        <>
          <select aria-label="Sprint" value={item.sprint_id ?? ''} disabled={off} onChange={(e) => void run(() => api.rankItem(env.projectKey, { ref: itemRef, sprintId: e.target.value || null }))}>
            <option value="">None</option>
            {item.sprint_id && !sprints.some((s) => s.id === item.sprint_id) && <option value={item.sprint_id}>Another sprint</option>}
            {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}{s.active ? ' (active)' : ''}</option>)}
          </select>
          {activity.pastSprints.length > 0 && <span className="tk-more" title={`Also in ${activity.pastSprints.join(', ')}`}>+{activity.pastSprints.length}</span>}
        </>
      ),
    }]),
    {
      id: 'release', label: tr('Fix version'), node: (
        <select aria-label="Fix version" value={item.release_id ?? ''} disabled={off} onChange={(e) => patch({ releaseId: e.target.value || null })}>
          <option value="">None</option>
          {releases.map((r) => <option key={r.id} value={r.id}>{r.name}{r.status === 'released' ? ' (released)' : ''}</option>)}
        </select>
      ),
    },
    {
      id: 'priority', label: tr('Priority'), node: (
        <>
          <PriorityIcon id={item.priority} />
          <select aria-label="Priority" value={item.priority} disabled={off} onChange={(e) => patch({ priority: e.target.value })}>
            {PRIORITIES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </>
      ),
    },
    ...(item.type === 'bug' ? [{
      id: 'severity', label: tr('Severity'), node: (
        <select aria-label="Severity" value={item.severity ?? ''} disabled={off} onChange={(e) => e.target.value && patch({ severity: e.target.value })}>
          {!item.severity && <option value="">None</option>}
          {['minor', 'major', 'critical'].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
        </select>
      ),
    }] : []),
    {
      id: 'assignee', label: tr('Assignee'), node: (
        <div className="tk-stack">
          <PersonPick env={env} label="Assignee" value={item.assignee_id} name={item.assignee} none="Unassigned" onPick={(id) => void run(() => api.setPeople(itemRef, { assigneeId: id }))} />
          {canEdit && item.assignee_id !== env.meId && env.members.some((m) => m.id === env.meId) && (
            <button className="link" disabled={busy} onClick={() => void run(() => api.setPeople(itemRef, { assigneeId: env.meId }))}>Assign to me</button>
          )}
        </div>
      ),
    },
    person('reporter', tr('Reporter'), item.reporter_id, item.reporter, (id) => void run(() => api.setPeople(itemRef, { reporterId: id })), tr('None')),
    person('qa', 'QA assignee', item.qa_assignee_id, item.qa_assignee, (id) => void run(() => api.setPeople(itemRef, { qaAssigneeId: id }))),
    ...(types.length ? [{
      id: 'type', label: tr('Type'), node: (
        <select aria-label="Type" value={item.item_type_id ?? ''} disabled={off} onChange={(e) => void run(() => api.setIssueType(itemRef, e.target.value))}>
          {!item.item_type_id && <option value="">{tr(item.type)}</option>}
          {/* A subtask type needs a parent, and an item with subtasks can't become one. */}
          {types.filter((t) => t.id === item.item_type_id || !t.subtask || (item.parent_ref && !item.subtasks?.length)).map((t) => <option key={t.id} value={t.id}>{tr(t.name)}</option>)}
        </select>
      ),
    }] : []),
    { id: 'parent', label: tr('Parent'), node: <ParentPick env={env} item={item} /> },
    ...(components.length || item.components?.length ? [{
      id: 'components', label: tr('Components'), node: (
        <Chips
          label="component" values={item.components ?? []} disabled={off}
          onChange={(v) => void run(() => api.setComponents(itemRef, v))}
          options={components.map((c) => c.name)}
        />
      ),
    }] : []),
    { id: 'labels', label: tr('Labels'), node: <Chips label="label" values={item.labels ?? []} disabled={off} onChange={(v) => patch({ labels: v })} /> },
    ...(item.subtask || item.type === 'epic' ? [] : [{
      id: 'points', label: tr('Story points'), node: (
        <select aria-label="Story points" value={item.story_points ?? ''} disabled={off} onChange={(e) => void run(() => api.setPoints(itemRef, e.target.value === '' ? null : Number(e.target.value)))}>
          <option value="">None</option>
          {points.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      ),
    }]),
    { id: 'start', label: tr('Start date'), node: <DayInput label="Start date" value={item.start_date} max={item.due_date} disabled={off} onSave={(v) => void run(() => api.setDates(itemRef, { startDate: v }))} /> },
    { id: 'due', label: tr('Due date'), node: <DayInput label="Due date" value={item.due_date} min={item.start_date} disabled={off} onSave={(v) => void run(() => api.setDates(itemRef, { dueDate: v }))} /> },
    ...fields
      .filter((f) => !f.item_types.length || (item.item_type_id && f.item_types.includes(item.item_type_id)))
      .map((f) => ({ id: f.id, label: f.name, node: <CustomValue key={`${f.id}:${String(item.fields?.[f.id] ?? '')}`} env={env} item={item} field={f} /> })),
  ];
  const more: Field[] = [
    { id: 'estimate', label: tr('Original estimate'), node: <TextValue key={item.estimate_minutes ?? 'none'} label="Original estimate" value={item.estimate_minutes ? duration(item.estimate_minutes) : ''} placeholder="Such as 2h 30m" disabled={off} onSave={(v) => patch({ estimate: v || null })} /> },
    { id: 'time', label: tr('Time tracking'), node: <TimeTracking time={activity.time} /> },
  ];

  const pinned = activity.pinned.map((id) => [...all, ...more].find((f) => f.id === id)).filter((f): f is Field => !!f);
  const isPinned = (id: string) => activity.pinned.includes(id);
  const pin = (id: string) => void run(() => api.pinFields(env.projectKey, isPinned(id) ? activity.pinned.filter((x) => x !== id) : [...activity.pinned, id]));
  const row = (f: Field) => (
    <div key={f.id} className="tk-field">
      <span className="tk-field-name">
        {f.label}
        <button className={`tk-pin${isPinned(f.id) ? ' on' : ''}`} disabled={busy} aria-pressed={isPinned(f.id)} aria-label={`${isPinned(f.id) ? 'Unpin' : 'Pin'} ${f.label}`} title={isPinned(f.id) ? 'Unpin: only you see your pins' : 'Pin to the top: only you see your pins'} onClick={() => pin(f.id)}>
          <Icon name="pin" />
        </button>
      </span>
      <div className="tk-field-value">{f.node}</div>
    </div>
  );
  return (
    <>
      {pinned.length > 0 && <Section id="pinned" title="My pinned fields">{pinned.map(row)}</Section>}
      <Section id="details" title="Details">{all.filter((f) => !isPinned(f.id)).map(row)}</Section>
      {development}
      <Section id="more" title="More fields" open={!!(activity.time.estimate || activity.time.spent)}>{more.filter((f) => !isPinned(f.id)).map(row)}</Section>
      <Section id="automation" title="Automation" open={activity.ruleRuns.length > 0} count={activity.ruleRuns.length || undefined}>
        {activity.ruleRuns.length === 0 && <p className="meta">No rule has run on this ticket yet. Rules are under Automation in the top bar.</p>}
        <ul className="tk-rules">
          {activity.ruleRuns.map((r) => (
            <li key={r.id} title={r.error ?? undefined}>
              <Icon name={r.status === 'failed' ? 'warn' : 'check'} /> <span>{r.rule}</span>
              {r.status === 'failed' && <span className="bad">failed</span>} <span className="meta" title={fullTime(r.at)}>{ago(r.at)}</span>
            </li>
          ))}
        </ul>
      </Section>
      {children}
      <p className="meta tk-stamps">
        {item.created_at && <span title={fullTime(item.created_at)}>Created {ago(item.created_at)}</span>}
        {item.updated_at && <span title={fullTime(item.updated_at)}>Updated {ago(item.updated_at)}</span>}
      </p>
    </>
  );
}

function PersonPick({ env, label, value, name, none, onPick }: { env: TicketEnv; label: string; value: string | null | undefined; name?: string | null; none: string; onPick: (id: string | null) => void }) {
  const who = env.members.find((m) => m.id === value);
  return (
    <span className="tk-person-pick">
      <Avatar name={value ? who?.name || who?.email || name || '?' : null} size={24} />
      <select aria-label={label} value={value ?? ''} disabled={!env.canEdit || env.busy} onChange={(e) => onPick(e.target.value || null)}>
        <option value="">{none}</option>
        {/* Someone who left the workspace still shows as who it was. */}
        {value && !who && <option value={value}>{name || 'Former member'}</option>}
        {env.members.map((m) => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
      </select>
    </span>
  );
}

function ParentPick({ env, item }: { env: TicketEnv; item: ItemDetail }) {
  const [picking, setPicking] = useState(false);
  const { api, itemRef, run } = env;
  if (picking) {
    return (
      <div className="tk-parent">
        <ItemSearch api={api} projectKey={env.projectKey} exclude={[itemRef]} label="Parent" placeholder="Find by title or key" onPick={(ref) => ref && void run(() => api.patchItem(itemRef, { parentRef: ref })).then(() => setPicking(false))} />
        <button className="ghost" onClick={() => setPicking(false)}>Cancel</button>
      </div>
    );
  }
  return (
    <span className="tk-parent">
      {item.parent_ref ? <button className="link mono" onClick={() => env.onOpenItem(item.parent_ref!)}>{item.parent_ref}</button> : <span className="meta">None</span>}
      {env.canEdit && <button className="ghost icon-only" title="Change the parent" aria-label="Change the parent" onClick={() => setPicking(true)}><Icon name="edit" /></button>}
      {env.canEdit && item.parent_ref && !item.subtask && <button className="ghost icon-only" title="Remove the parent" aria-label="Remove the parent" disabled={env.busy} onClick={() => void run(() => api.patchItem(itemRef, { parentRef: null }))}><Icon name="close" /></button>}
    </span>
  );
}

function Chips({ label, values, options, disabled, onChange }: { label: string; values: string[]; options?: string[]; disabled: boolean; onChange: (v: string[]) => void }) {
  const [text, setText] = useState('');
  const add = (v: string) => {
    const word = v.trim();
    if (word && !values.some((x) => x.toLowerCase() === word.toLowerCase())) onChange([...values, word]);
    setText('');
  };
  const left = options?.filter((o) => !values.includes(o));
  return (
    <span className="tk-chipset">
      {values.map((v) => (
        <span key={v} className="label">{v}<button aria-label={`Remove ${v}`} disabled={disabled} onClick={() => onChange(values.filter((x) => x !== v))}>×</button></span>
      ))}
      {left ? left.length > 0 && (
        <select value="" disabled={disabled} aria-label={`Add a ${label}`} onChange={(e) => add(e.target.value)}>
          <option value="">{values.length ? '+ Add' : 'None'}</option>
          {left.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : (
        <input value={text} disabled={disabled} maxLength={100} placeholder={values.length ? '+ Add' : 'None'} aria-label={`Add a ${label}`} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ',') && (e.preventDefault(), add(text))} onBlur={() => add(text)} />
      )}
    </span>
  );
}

/** A day that saves once it is whole: typing a year digit by digit doesn't save year 2. */
function DayInput({ label, value, min, max, disabled, onSave }: { label: string; value: string | null | undefined; min?: string | null; max?: string | null; disabled: boolean; onSave: (v: string | null) => void }) {
  const [text, setText] = useState<string | null>(null);
  const save = (v: string) => {
    setText(null);
    if (v !== (value ?? '')) onSave(v || null);
  };
  return (
    <input
      type="date" aria-label={label} className={value ? '' : 'empty'} disabled={disabled} min={min ?? undefined} max={max ?? undefined}
      value={text ?? value ?? ''}
      onChange={(e) => setText(e.target.value)}
      onBlur={(e) => save(e.target.value)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function TextValue({ label, value, placeholder = tr('None'), type = 'text', disabled, onSave }: { label: string; value: string; placeholder?: string; type?: string; disabled: boolean; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <input
      aria-label={label} type={type} step={type === 'number' ? 'any' : undefined} value={text} placeholder={placeholder} disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text.trim() !== value && onSave(text.trim())}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function CustomValue({ env, item, field }: { env: TicketEnv; item: ItemDetail; field: CustomField }) {
  const raw = item.fields?.[field.id];
  const value = raw !== undefined && !Array.isArray(raw) ? String(raw) : '';
  const off = !env.canEdit || env.busy;
  if (field.kind === 'multi') {
    const values = Array.isArray(raw) ? raw : value ? [value] : [];
    return <Chips label={field.name} values={values} options={field.options} disabled={off} onChange={(v) => void env.run(() => env.api.setFields(item.ref, { [field.id]: v.length ? v : null }))} />;
  }
  const save = (v: string | null) => void env.run(() => env.api.setFields(item.ref, { [field.id]: v || null }));
  if (field.kind === 'user') return <PersonPick env={env} label={field.name} value={value || null} none="None" onPick={save} />;
  if (field.kind === 'date') return <DayInput label={field.name} value={value || null} disabled={off} onSave={save} />;
  if (field.kind === 'select') {
    return (
      <select aria-label={field.name} value={value} disabled={off} onChange={(e) => save(e.target.value)}>
        <option value="">None</option>
        {value && !field.options.includes(value) && <option value={value}>{value}</option>}
        {field.options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  if (field.kind === 'long') {
    return (
      <textarea
        className="tk-long" aria-label={field.name} rows={2} maxLength={20_000} defaultValue={value} disabled={off} placeholder="None"
        onBlur={(e) => e.target.value.trim() !== value && save(e.target.value.trim())}
      />
    );
  }
  return (
    <>
      <TextValue label={field.name} value={value} type={field.kind === 'number' ? 'number' : field.kind === 'url' ? 'url' : 'text'} disabled={off} onSave={save} />
      {field.kind === 'url' && /^https?:\/\//i.test(value) && <a href={value} target="_blank" rel="noreferrer noopener" title="Open link" aria-label={`Open ${field.name}`}>↗</a>}
    </>
  );
}

function TimeTracking({ time }: { time: TicketActivity['time'] }) {
  if (!time.spent && !time.estimate) return <span className="meta">No time logged</span>;
  const over = !!time.estimate && time.spent > time.estimate;
  return (
    <div className="tk-time">
      <div className="sub-bar" role="img" aria-label={time.estimate ? `${duration(time.spent)} logged of ${duration(time.estimate)}` : `${duration(time.spent)} logged`}>
        <span className={over ? 'over' : ''} style={{ width: `${time.estimate ? Math.min(100, (100 * time.spent) / time.estimate) : 100}%` }} />
      </div>
      <span className="meta">{duration(time.spent)} logged{time.estimate ? (over ? `, ${duration(time.spent - time.estimate)} over` : `, ${duration(time.remaining ?? 0)} left`) : ''}</span>
    </div>
  );
}

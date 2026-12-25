import { useEffect, useState } from 'react';
import { MultiPick } from './Pickers';
import type { Api, CustomField, FieldValues, ItemChecklist, ItemDetail, ItemTransition, Member, MoveExtras } from './api';

/** An input for one custom field value, by its kind. Several choices are held as lines. */
function FieldInput({
  field, value, onChange, autoFocus, members,
}: { field: CustomField; value: string; onChange: (v: string) => void; autoFocus?: boolean; members: Member[] }) {
  if (field.kind === 'user') {
    return (
      <select aria-label={field.name} value={value} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus}>
        <option value="">None</option>
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name || m.email}
          </option>
        ))}
      </select>
    );
  }
  if (field.kind === 'select') {
    return (
      <select aria-label={field.name} value={value} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus}>
        <option value="">None</option>
        {field.options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }
  if (field.kind === 'multi') {
    const picked = value ? value.split('\n') : [];
    return <MultiPick label={field.name} options={field.options.map((o) => ({ id: o, name: o }))} value={picked} none="None" onChange={(v) => onChange(v.join('\n'))} />;
  }
  if (field.kind === 'long') return <textarea aria-label={field.name} rows={3} value={value} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} />;
  return (
    <input
      aria-label={field.name}
      type={field.kind === 'text' ? 'text' : field.kind}
      placeholder={field.kind === 'url' ? 'https://' : ''}
      value={value}
      autoFocus={autoFocus}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/**
 * Asks for what a move needs before it is made: a note saying why (Blocked, Fix Required) and
 * the fields the status wants filled in (a resolution for Abandoned, a write-up link for Done).
 */
export function MoveForm({
  api, itemRef, move, fields, members, onDone, onCancel,
}: {
  api: Api;
  itemRef: string;
  move: ItemTransition;
  fields: CustomField[];
  members: Member[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const key = itemRef.slice(0, itemRef.lastIndexOf('-'));
  const [note, setNote] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [resolutions, setResolutions] = useState<string[]>([]);
  const [releases, setReleases] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const asks = move.asks ?? { note: false, fields: [] };
  useEffect(() => {
    if (asks.fields.some((f) => f.id === 'resolution')) api.workSettings(key).then((s) => setResolutions(s.resolutions), () => setResolutions([]));
    if (asks.fields.some((f) => f.id === 'release')) api.releases(key).then((r) => setReleases(r.filter((x) => !x.archived)), () => setReleases([]));
  }, [api, key, asks.fields]);
  const set = (id: string, v: string) => setValues({ ...values, [id]: v });
  const submit = async () => {
    setBusy(true);
    setError('');
    const extras: MoveExtras = {};
    if (note.trim()) extras.note = note.trim();
    const custom: FieldValues = {};
    for (const f of asks.fields) {
      const v = values[f.id]?.trim();
      if (!v) continue;
      if (f.id === 'resolution') extras.resolution = v;
      else if (f.id === 'release') extras.releaseId = v;
      else if (f.id === 'story_points') extras.storyPoints = Number(v);
      else if (f.id === 'due_date') extras.dueDate = v;
      else if (f.id === 'description') extras.description = v;
      else custom[f.id] = fields.find((c) => c.id === f.id)?.kind === 'multi' ? v.split('\n') : v;
    }
    if (Object.keys(custom).length) extras.fields = custom;
    try {
      await api.setState(itemRef, move.id, extras);
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // Built-in fields the form can't fill here (assignee, sprint) are named so people know what to set first.
  const elsewhere = asks.fields.filter((f) => f.id === 'assignee' || f.id === 'sprint');
  return (
    <form
      className="move-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <b>Move to {move.name}</b>
      {asks.note && (
        <label>
          Why
          <textarea rows={2} value={note} autoFocus placeholder="A note for the item's history" onChange={(e) => setNote(e.target.value)} />
        </label>
      )}
      {asks.fields
        .filter((f) => !elsewhere.includes(f))
        .map((f, i) => {
          const custom = fields.find((c) => c.id === f.id);
          return (
            <label key={f.id}>
              {f.name}
              {f.id === 'resolution' ? (
                <select aria-label="Resolution" value={values[f.id] ?? ''} autoFocus={!asks.note && i === 0} onChange={(e) => set(f.id, e.target.value)}>
                  <option value="">Pick one</option>
                  {resolutions.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              ) : f.id === 'release' ? (
                <select aria-label="Release" value={values[f.id] ?? ''} onChange={(e) => set(f.id, e.target.value)}>
                  <option value="">Pick a release</option>
                  {releases.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              ) : custom ? (
                <FieldInput field={custom} members={members} value={values[f.id] ?? ''} onChange={(v) => set(f.id, v)} autoFocus={!asks.note && i === 0} />
              ) : (
                <input
                  aria-label={f.name}
                  type={f.id === 'due_date' ? 'date' : f.id === 'story_points' ? 'number' : 'text'}
                  value={values[f.id] ?? ''}
                  onChange={(e) => set(f.id, e.target.value)}
                />
              )}
            </label>
          );
        })}
      {elsewhere.length > 0 && <p className="meta">Set {elsewhere.map((f) => f.name.toLowerCase()).join(' and ')} on the item first.</p>}
      {move.reason && !move.allowed && <p className="meta warn">{move.reason}</p>}
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <span className="spacer" />
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Moving…' : `Move to ${move.name}`}
        </button>
      </div>
    </form>
  );
}

/** The item's checklists (Definition of Ready, Definition of Done), ticked in place. */
export function ItemChecklists({ api, item, onChange }: { api: Api; item: ItemDetail; onChange: () => void }) {
  const [lists, setLists] = useState<ItemChecklist[]>(item.checklists ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setLists(item.checklists ?? []), [item.checklists]);
  if (!lists.length) return null;
  const tick = async (list: ItemChecklist, text: string, done: boolean) => {
    setBusy(true);
    try {
      setLists(await api.tick(item.ref, list.id, text, done));
      setError('');
      onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="item-checklists">
      {lists.map((l) => {
        const done = l.items.filter((i) => i.done).length;
        return (
          <details key={l.id} className="item-checklist" open={done < l.items.length}>
            <summary>
              <b>{l.name}</b>{' '}
              <span className={`meta ${done === l.items.length ? 'ok' : ''}`}>
                {done} of {l.items.length}
              </span>
              <span className="sub-bar" aria-hidden="true">
                <span style={{ width: `${(100 * done) / l.items.length}%` }} />
              </span>
            </summary>
            <ul>
              {l.items.map((i) => (
                <li key={i.text}>
                  <label title={i.done && i.by ? `Ticked by ${i.by}` : undefined}>
                    <input type="checkbox" checked={i.done} disabled={busy} onChange={(e) => tick(l, i.text, e.target.checked)} />
                    <span className={i.done ? 'done-line' : ''}>{i.text}</span>
                  </label>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

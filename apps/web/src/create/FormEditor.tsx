import { tr } from '../i18n';
import { useEffect, useState } from 'react';
import type { Api, CopiedForms, CreateForms, CustomField, FormField, IssueType } from '../api';
import { Icon } from '../icons';
import { PRIORITIES } from '../ticket/bits';
import { MultiPick } from '../Pickers';
import { nameOf } from './FieldControl';
import './create.css';

/** Project settings > Fields: what the Create window asks for, per issue type. */
export function FormEditor({ api, projectKey, onFields }: { api: Api; projectKey: string; /** Copying from Jira can add custom fields. */ onFields: () => void }) {
  const [types, setTypes] = useState<IssueType[]>([]);
  const [setup, setSetup] = useState<CreateForms | null>(null);
  const [typeId, setTypeId] = useState('');
  const [rows, setRows] = useState<FormField[] | null>(null);
  const [jiraKey, setJiraKey] = useState('');
  const [asking, setAsking] = useState(false);
  const [copied, setCopied] = useState<CopiedForms | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([api.issueTypes(projectKey), api.createForms(projectKey)]).then(([t, s]) => {
      setTypes(t);
      setSetup(s);
      setTypeId((id) => (t.some((x) => x.id === id) ? id : t[0]?.id ?? ''));
    }, (e) => setError(e.message));
    api.jiraSync(projectKey).then((s) => setJiraKey(/\bproject\s*=\s*"?([A-Za-z][A-Za-z0-9_]*)/i.exec(s?.query ?? '')?.[1]?.toUpperCase() ?? ''), () => undefined);
  }, [api, projectKey]);
  const form = setup?.forms.find((f) => f.typeId === typeId);
  if (!setup || !form) return error ? <p className="error">{error}</p> : null;
  const fields = rows ?? form.fields;
  const subtask = types.find((t) => t.id === typeId)?.subtask;

  const change = (next: FormField[]) => (setRows(next), setNote(''));
  const patch = (i: number, p: Partial<FormField>) => change(fields.map((f, j) => (j === i ? { ...f, ...p } : f)));
  const move = (i: number, by: number) => {
    const next = [...fields];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    change(next);
  };
  const act = async (what: () => Promise<CreateForms>, done: string) => {
    setBusy(true);
    setError('');
    try {
      setSetup(await what());
      setRows(null);
      setNote(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const copy = () => act(async () => {
    setAsking(false);
    setCopied(null);
    setCopied(await api.copyCreateForms(projectKey, jiraKey));
    onFields();
    return api.createForms(projectKey);
  }, '');

  return (
    <section className="tile wide work-rules">
      <h3>Create form</h3>
      <p className="meta">
        What the Create window asks for, in this order. Required fields must be filled in there; quick ways to add an item, such as the
        backlog's one-line box, automation and the API, don't ask for them.
      </p>
      {setup.jira && (
        <div className="cfe-bar">
          <span>Use the same form as Jira project</span>
          <input value={jiraKey} aria-label="Jira project" placeholder="PE" size={8} maxLength={50} onChange={(e) => setJiraKey(e.target.value.toUpperCase().trim())} />
          {asking ? (
            <>
              <span>This replaces the forms below and adds Jira's custom fields.</span>
              <button className="primary" disabled={busy} onClick={() => void copy()}>Copy the forms</button>
              <button className="ghost" onClick={() => setAsking(false)}>Cancel</button>
            </>
          ) : <button disabled={busy || !jiraKey} onClick={() => setAsking(true)}>{busy ? 'Copying…' : 'Copy from Jira'}</button>}
        </div>
      )}
      {copied && (
        <div className="meta" role="status">
          <p className="ok">Copied the forms of {copied.types.join(', ')} from {copied.projectKey}. {copied.added.length ? `New fields: ${copied.added.join(', ')}.` : 'No new fields.'}</p>
          {copied.warnings.length > 0 && <ul>{copied.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
        </div>
      )}
      <div className="cfe-bar">
        <label>Work type{' '}
          <select value={typeId} onChange={(e) => (setTypeId(e.target.value), setRows(null), setNote(''))}>
            {types.map((t) => <option key={t.id} value={t.id}>{tr(t.name)}</option>)}
          </select>
        </label>
        {rows && <span className="meta">Not saved yet</span>}
      </div>
      <div className="cfe-list">
        <div className="cfe-row head"><span>Field</span><span>Shown</span><span>Required</span><span>Starts with</span><span /></div>
        {fields.map((f, i) => {
          const name = nameOf(f.id, setup.fields);
          const fixed = subtask && f.id === 'parent';
          return (
            <div key={f.id} className={`cfe-row ${f.place}`}>
              <span>{name}</span>
              <select aria-label={`Where ${name} shows`} value={f.place} disabled={fixed} onChange={(e) => patch(i, { place: e.target.value as FormField['place'], ...(e.target.value === 'hidden' ? { required: false } : {}) })}>
                <option value="main">On the form</option><option value="more">Under More fields</option><option value="hidden">Not shown</option>
              </select>
              <label><input type="checkbox" aria-label={`${name} is required`} checked={f.required} disabled={fixed || f.place === 'hidden'} onChange={(e) => patch(i, { required: e.target.checked })} /> {f.required ? 'Yes' : 'No'}</label>
              <StartsWith name={name} field={f} own={setup.fields.find((c) => c.id === f.id)} onChange={(v) => patch(i, { default: v })} />
              <span className="cfe-move">
                <button className="ghost icon-only" aria-label={`Move ${name} up`} disabled={!i} onClick={() => move(i, -1)}><Icon name="up" /></button>
                <button className="ghost icon-only" aria-label={`Move ${name} down`} disabled={i === fields.length - 1} onClick={() => move(i, 1)}><Icon name="down" /></button>
              </span>
            </div>
          );
        })}
      </div>
      <div className="actions">
        {form.configured && <button disabled={busy} onClick={() => void act(() => api.resetCreateForm(projectKey, typeId), tr('Back to the usual form.'))}>Use the usual form</button>}
        <span className="spacer" />
        <button className="primary" disabled={busy || !rows} onClick={() => void act(() => api.setCreateForm(projectKey, typeId, fields), tr('Form saved.'))}>Save form</button>
      </div>
      {note && <p className="meta ok">{note}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

/** A field's starting value; built-in fields besides the priority have none. */
function StartsWith({ name, field, own, onChange }: { name: string; field: FormField; own?: CustomField; onChange: (v: FormField['default']) => void }) {
  const label = tr(`${name} starts with`);
  const v = field.default;
  if (own?.kind === 'multi') return <MultiPick label={label} options={own.options.map((o) => ({ id: o, name: o }))} value={Array.isArray(v) ? v : []} none="Nothing" onChange={(x) => onChange(x.length ? x : undefined)} />;
  const choices = field.id === 'priority' ? PRIORITIES : own?.kind === 'select' ? own.options.map((o) => ({ id: o, label: o })) : null;
  if (choices) {
    return (
      <select aria-label={label} value={String(v ?? '')} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">{field.id === 'priority' ? 'Medium' : 'Nothing'}</option>
        {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
    );
  }
  if (!own || own.kind === 'user' || own.kind === 'date' || own.kind === 'long') return <span className="meta">Empty</span>;
  return <input aria-label={label} type={own.kind === 'number' ? 'number' : 'text'} step="any" value={String(v ?? '')} placeholder="Nothing" onChange={(e) => onChange(e.target.value || undefined)} />;
}

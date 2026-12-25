import { tr } from './i18n';
import { useEffect, useState } from 'react';
import type { Api, Checklist, CustomField, IssueType, WorkflowState, WorkSettings } from './api';
import { FormEditor } from './create/FormEditor';
import { ListInput, MultiPick } from './Pickers';

const KINDS: { id: CustomField['kind']; label: string }[] = [
  { id: 'select', label: tr('Pick list') },
  { id: 'multi', label: tr('Several choices') },
  { id: 'text', label: tr('Text') },
  { id: 'long', label: tr('Paragraph') },
  { id: 'number', label: tr('Number') },
  { id: 'url', label: tr('Link') },
  { id: 'date', label: tr('Date') },
  { id: 'user', label: tr('Person') },
];

/** The fields delivery teams often keep on a Jira ticket. The choices are only a start: teams change them here. */
const DELIVERY_FIELDS: [string, CustomField['kind'], string[]?][] = [
  ['PM Owner', 'user'], ['Triage', 'select', ['Needs triage', 'Accepted', 'Rejected']], ['Planning Quarter', 'text'], ['User Persona', 'text'],
  ['Partner', 'text'], ['Feature Flag', 'text'], ['Go live blocker?', 'select', ['Yes', 'No']], ['Design Link', 'url'], ['QA Handover Date', 'date'],
  ['UAT Assignee', 'user'], ['Adjusted Story Points', 'number'], ['QA Estimation', 'number'], ['Projected UAT completion', 'date'],
  ['Prod due date for partner', 'date'], ['POD Name', 'text'], ['Assigned EM', 'user'],
];

interface FieldRow {
  id?: string;
  name: string;
  kind: CustomField['kind'];
  options: string[];
  itemTypes: string[];
}

interface ListRow {
  id?: string;
  name: string;
  /** One line per item, as typed. */
  text: string;
  itemTypes: string[];
}

function useTypes(api: Api, projectKey: string) {
  const [types, setTypes] = useState<IssueType[]>([]);
  useEffect(() => {
    api.issueTypes(projectKey).then(setTypes, () => setTypes([]));
  }, [api, projectKey]);
  return types.map((t) => ({ id: t.id, name: tr(t.name) }));
}

/** Project settings > Fields & checklists: custom fields, resolutions, and checklists such as a Definition of Ready. */
export function FieldsEditor({ api, projectKey }: { api: Api; projectKey: string }) {
  const types = useTypes(api, projectKey);
  const [fields, setFields] = useState<FieldRow[] | null>(null);
  const [lists, setLists] = useState<ListRow[] | null>(null);
  const [resolutions, setResolutions] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  // The create form is read again once the fields change.
  const [saved, setSaved] = useState(0);

  const load = () => {
    api.fields(projectKey).then(
      (f) => setFields(f.map((x) => ({ id: x.id, name: x.name, kind: x.kind, options: x.options, itemTypes: x.item_types }))),
      (e) => setError(e.message),
    );
    api.checklists(projectKey).then(
      (c: Checklist[]) => setLists(c.map((x) => ({ id: x.id, name: x.name, text: x.items.join('\n'), itemTypes: x.item_types }))),
      (e) => setError(e.message),
    );
    api.workSettings(projectKey).then((s) => setResolutions(s.resolutions), (e) => setError(e.message));
  };
  useEffect(load, [api, projectKey]);
  if (!fields || !lists || !resolutions) return error ? <p className="error">{error}</p> : null;

  const patchField = (i: number, p: Partial<FieldRow>) => (setFields(fields.map((f, j) => (j === i ? { ...f, ...p } : f))), setNote(''));
  const patchList = (i: number, p: Partial<ListRow>) => (setLists(lists.map((f, j) => (j === i ? { ...f, ...p } : f))), setNote(''));
  const missing = DELIVERY_FIELDS.filter(([name]) => !fields.some((f) => f.name.trim().toLowerCase() === name.toLowerCase()));
  const save = async (what: 'fields' | 'lists' | 'resolutions') => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      if (what === 'fields') {
        await api.setFieldsConfig(projectKey, fields.map((f) => ({ ...(f.id ? { id: f.id } : {}), name: f.name, kind: f.kind, options: f.options, itemTypes: f.itemTypes })));
        setNote(tr('Fields saved.'));
        setSaved((n) => n + 1);
      } else if (what === 'lists') {
        await api.setChecklists(
          projectKey,
          lists.map((c) => ({ ...(c.id ? { id: c.id } : {}), name: c.name, items: c.text.split('\n').map((l) => l.trim()).filter(Boolean), itemTypes: c.itemTypes })),
        );
        setNote(tr('Checklists saved.'));
      } else {
        await api.setWorkSettings(projectKey, { resolutions });
        setNote(tr('Resolutions saved.'));
      }
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <FormEditor key={saved} api={api} projectKey={projectKey} onFields={load} />
      <section className="tile wide work-rules">
        <h3>Custom fields</h3>
        <p className="meta">
          Fields your team fills in on items, such as a QA Task Type pick list or a link to the write-up. Show a field on some issue types
          only, ask for it before a status (Workflow &gt; Entering a status &gt; Fields are filled in), and search it in quotes:{' '}
          <span className="mono">"QA Task Type" = Regression</span>.
        </p>
        <div className="wf-rows">
          {fields.map((f, i) => (
            <div key={f.id ?? `new-${i}`} className="wf-row field-row">
              <input className="wf-name" value={f.name} maxLength={60} aria-label="Field name" onChange={(e) => patchField(i, { name: e.target.value })} />
              <select value={f.kind} aria-label="Kind" onChange={(e) => patchField(i, { kind: e.target.value as CustomField['kind'] })}>
                {KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
              <MultiPick label={`Issue types that show ${f.name}`} options={types} value={f.itemTypes} none="All types" onChange={(itemTypes) => patchField(i, { itemTypes })} />
              <span className="spacer" />
              <button className="link danger" onClick={() => setFields(fields.filter((_, j) => j !== i))}>
                Remove
              </button>
              {(f.kind === 'select' || f.kind === 'multi') && (
                <details className="field-choices" open={!f.options.length}>
                  <summary>{f.options.length} {f.options.length === 1 ? 'choice' : 'choices'}</summary>
                  <textarea
                    key={`${f.id ?? i}-opts`} rows={Math.min(10, Math.max(3, f.options.length + 1))} aria-label={`Choices of ${f.name}`} placeholder="One choice per line"
                    defaultValue={f.options.join('\n')} onBlur={(e) => patchField(i, { options: e.target.value.split('\n').map((o) => o.trim()).filter(Boolean) })}
                  />
                </details>
              )}
            </div>
          ))}
          {!fields.length && <p className="meta">No custom fields yet.</p>}
        </div>
        <div className="actions">
          <button onClick={() => setFields([...fields, { name: 'New field', kind: 'text', options: [], itemTypes: [] }])}>Add a field</button>
          {missing.length > 0 && (
            <button title={missing.map(([name]) => name).join(', ')} onClick={() => (setFields([...fields, ...missing.map(([name, kind, options]) => ({ name, kind, options: options ?? [], itemTypes: [] }))]), setNote(''))}>
              Add Jira's delivery fields
            </button>
          )}
          <span className="spacer" />
          <button className="primary" disabled={busy} onClick={() => save('fields')}>
            Save fields
          </button>
        </div>
      </section>

      <section className="tile wide work-rules">
        <h3>Resolutions</h3>
        <p className="meta">
          Why finished work finished, as in Jira. An item reaching a done-stage status without one gets the first; a status can ask for one
          (Abandoned with Duplicate, Won't Fix or Obsolete). Reopening an item clears it.
        </p>
        <ListInput key={resolutions.join('|')} label="Resolutions" value={resolutions} onChange={setResolutions} />
        <div className="actions">
          <span className="spacer" />
          <button className="primary" disabled={busy} onClick={() => save('resolutions')}>
            Save resolutions
          </button>
        </div>
      </section>

      <section className="tile wide work-rules">
        <h3>Checklists</h3>
        <p className="meta">
          Lines people tick on an item, such as a Definition of Ready on stories or a Definition of Done. A status can ask for them to be
          ticked first (Workflow &gt; Entering a status &gt; Its checklists are ticked).
        </p>
        <div className="checklist-rows">
          {lists.map((c, i) => (
            <div key={c.id ?? `new-${i}`} className="checklist-row">
              <div className="wf-row">
                <input className="wf-name" value={c.name} maxLength={60} aria-label="Checklist name" onChange={(e) => patchList(i, { name: e.target.value })} />
                <MultiPick label={`Issue types with ${c.name}`} options={types} value={c.itemTypes} none="All types" onChange={(itemTypes) => patchList(i, { itemTypes })} />
                <span className="meta">{c.text.split('\n').filter((l) => l.trim()).length} lines</span>
                <span className="spacer" />
                <button className="link danger" onClick={() => setLists(lists.filter((_, j) => j !== i))}>
                  Remove
                </button>
              </div>
              <textarea rows={Math.min(10, Math.max(3, c.text.split('\n').length))} aria-label={`Lines of ${c.name}`} value={c.text} onChange={(e) => patchList(i, { text: e.target.value })} />
            </div>
          ))}
          {!lists.length && <p className="meta">No checklists yet.</p>}
        </div>
        <div className="actions">
          <button onClick={() => setLists([...lists, { name: tr('Definition of Done'), text: '', itemTypes: [] }])}>Add a checklist</button>
          <span className="spacer" />
          <button className="primary" disabled={busy} onClick={() => save('lists')}>
            Save checklists
          </button>
        </div>
        {note && <p className="meta ok">{note}</p>}
        {error && <p className="error">{error}</p>}
      </section>
    </>
  );
}

/** Project settings > Limits & sprints: a WIP limit per person and the statuses that count as sprint-complete. */
export function LimitsEditor({ api, projectKey }: { api: Api; projectKey: string }) {
  const [settings, setSettings] = useState<WorkSettings | null>(null);
  const [states, setStates] = useState<WorkflowState[]>([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.workSettings(projectKey).then(setSettings, (e) => setError(e.message));
    api.workflow(projectKey).then(setStates, () => setStates([]));
  }, [api, projectKey]);
  if (!settings) return error ? <p className="error">{error}</p> : null;
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      setSettings(await api.setWorkSettings(projectKey, { personWipLimit: settings.personWipLimit, sprintDoneStates: settings.sprintDoneStates }));
      setNote(tr('Saved.'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="tile wide work-rules">
      <h3>Work in progress</h3>
      <p className="meta">
        The most items one person should hold in progress or review at a time, subtasks included. The board warns when someone is over it;
        nothing is blocked. Set a limit for each board column in Board settings.
      </p>
      <label className="state-pick">
        Per person{' '}
        <input
          type="number"
          min={1}
          max={99}
          className="num-input"
          aria-label="WIP limit per person"
          value={settings.personWipLimit ?? ''}
          placeholder="no limit"
          onChange={(e) => (setSettings({ ...settings, personWipLimit: e.target.value ? Number(e.target.value) : null }), setNote(''))}
        />
      </label>

      <h3>Sprint-complete statuses</h3>
      <p className="meta">
        When the release window doesn't follow the sprint, work can finish its sprint before it is Done. Items in these statuses count as
        completed in sprint reports, points and velocity, and stay in their sprint when it completes. Done always counts.
      </p>
      <MultiPick
        label="Statuses that count as sprint-complete"
        options={states.filter((s) => s.stage !== 'done').map((s) => ({ id: s.id, name: tr(s.name) }))}
        value={settings.sprintDoneStates}
        none="Only Done"
        onChange={(sprintDoneStates) => (setSettings({ ...settings, sprintDoneStates }), setNote(''))}
      />
      <div className="actions">
        <span className="spacer" />
        <button className="primary" disabled={busy} onClick={save}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
      {note && <p className="meta ok">{note}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

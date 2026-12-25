import { locale, tr } from './i18n';
import { useCallback, useEffect, useState } from 'react';
import type { Api, AppInstall, AutomationRule, RuleAction, RuleInput, RuleRun, RuleSetFields, RuleTemplate, RuleTrigger } from './api';
import { Icon } from './icons';
import { ProjectPicker } from './Marketplace';

/** Jira-style automation: "When this happens, if it matches, then do that." */

const TRIGGERS: { on: RuleTrigger['on']; label: string; hint: string }[] = [
  { on: 'item.created', label: tr('Item created'), hint: tr('A story, task, epic or bug is created.') },
  { on: 'item.transitioned', label: tr('Status changed'), hint: tr('An item moves to another status.') },
  { on: 'item.changed', label: tr('Field changed'), hint: tr('Chosen fields of an item change.') },
  { on: 'item.assigned', label: tr('Item assigned'), hint: tr('Someone is assigned an item.') },
  { on: 'item.claimed', label: tr('Item claimed'), hint: tr('A person or agent claims an item.') },
  { on: 'item.linked', label: tr('Code linked'), hint: tr('A pull request or commit is linked to an item.') },
  { on: 'run.completed', label: tr('Test run finished'), hint: tr('A CI upload or browser run finishes.') },
  { on: 'test.failed', label: tr('Test failed'), hint: tr('One test result is marked failed.') },
  { on: 'schedule', label: tr('On a schedule (SLA)'), hint: tr('Checks a TQL query on a timer and acts on each match once per status.') },
];
const ITEM_TRIGGERS = ['item.created', 'item.transitioned', 'item.changed', 'item.assigned', 'item.claimed', 'item.linked', 'schedule'];
const FIELDS = ['status', 'state', 'assignee', 'priority', 'severity', 'labels', 'sprint', 'release', 'title', 'description', 'components', 'issue_type', 'due_date', 'start_date'];
const STAGES = [['backlog', tr('Backlog')], ['todo', tr('To do')], ['in_progress', tr('In progress')], ['in_review', tr('In review')], ['done', tr('Done')]];
const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'];
const SEVERITIES = ['minor', 'major', 'critical'];
const ACTIONS: { do: RuleAction['do']; label: string }[] = [
  { do: 'set', label: tr('Edit the item') },
  { do: 'create', label: tr('Create an item') },
  { do: 'notify', label: tr('Send a message') },
];

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return tr('just now');
  if (s < 3600) return tr(`${Math.floor(s / 60)} min ago`);
  if (s < 86400) return tr(`${Math.floor(s / 3600)} h ago`);
  return new Date(iso).toLocaleDateString(locale);
};
const RAN_BY: Record<string, string> = {
  'work_item.created': tr('Item created'), 'defect.created': tr('Bug filed'), 'work_item.updated': tr('Item changed'),
  'work_item.claimed': tr('Item claimed'), 'work_item.linked': tr('Code linked'), 'test_run.completed': tr('Run finished'),
  'test_result.failed': tr('Test failed'), schedule: tr('Schedule'), 'run by hand': tr('Run by hand'),
};
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
const blankAction = (kind: RuleAction['do'], installs: AppInstall[]): RuleAction =>
  kind === 'set'
    ? { do: 'set', target: 'item', if: '', fields: {} }
    : kind === 'create'
      ? { do: 'create', type: 'task', title: '', underItem: false }
      : { do: 'notify', installId: installs[0]?.id ?? '', message: '{{ref}} "{{title}}": ' };

function defaultTrigger(on: RuleTrigger['on']): RuleTrigger {
  if (on === 'item.changed') return { on, fields: [] };
  if (on === 'item.transitioned') return { on, to: '' };
  if (on === 'run.completed') return { on, onlyFailed: true };
  if (on === 'schedule') return { on, every: 'hour', query: '' };
  return { on };
}

/** Drops empty optional fields, so the API only sees what was filled in. */
function clean(rule: RuleInput): RuleInput {
  const actions = rule.actions.map((a): RuleAction => {
    if (a.do === 'set') {
      const f: RuleSetFields = {};
      for (const [k, v] of Object.entries(a.fields)) {
        if (Array.isArray(v) ? v.length : v) (f as Record<string, unknown>)[k] = v;
      }
      return { ...a, if: a.if.trim(), fields: f };
    }
    if (a.do === 'create') {
      const out: Record<string, unknown> = { ...a };
      for (const k of ['issueType', 'description', 'priority', 'severity', 'assignee']) if (!out[k]) delete out[k];
      if (!a.labels?.length) delete out.labels;
      if (a.type !== 'bug') delete out.severity;
      return out as RuleAction;
    }
    return a;
  });
  const onItem = ITEM_TRIGGERS.includes(rule.trigger.on);
  return { ...rule, name: rule.name.trim(), condition: onItem ? rule.condition.trim() : '', actions };
}

function then(a: RuleAction, installs: AppInstall[]): string {
  if (a.do === 'notify') return tr(`message ${installs.find((i) => i.id === a.installId)?.name ?? 'an app'}`);
  if (a.do === 'create') return tr(`create ${a.type}${a.underItem ? ' under it' : ''}`);
  const f = a.fields;
  const parts = [
    f.state && `status → ${f.state}`, f.status && `status → ${STAGES.find((s) => s[0] === f.status)?.[1]}`,
    tr(f.priority && `priority → ${f.priority}`), tr(f.severity && `severity → ${f.severity}`), tr(f.assignee && `assignee → ${f.assignee}`),
    f.addLabels?.length && `+${f.addLabels.join(', ')}`, f.removeLabels?.length && `−${f.removeLabels.join(', ')}`,
  ].filter(Boolean);
  return tr(`${a.target === 'parent' ? 'parent: ' : ''}${parts.join(', ')}`);
}

export function Automation({ api, admin }: { api: Api; admin: boolean }) {
  const [rules, setRules] = useState<AutomationRule[] | null>(null);
  const [library, setLibrary] = useState<RuleTemplate[]>([]);
  const [variables, setVariables] = useState<string[]>([]);
  const [installs, setInstalls] = useState<AppInstall[]>([]);
  const [editing, setEditing] = useState<{ id?: string; rule: RuleInput } | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.rules().then(setRules, (e) => setError((e as Error).message));
  }, [api]);
  useEffect(() => {
    load();
    api.ruleLibrary().then((l) => (setLibrary(l.rules), setVariables(l.variables)), () => {});
    api.appInstalls().then(setInstalls, () => {});
  }, [api, load]);
  // Keep the "last run" column fresh while rules fire in the background.
  useEffect(() => {
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const fromTemplate = (t: RuleTemplate) => {
    const rule = JSON.parse(JSON.stringify(t.rule).replaceAll('{{install}}', installs[0]?.id ?? '')) as RuleInput;
    setEditing({ rule: { ...rule, projects: [], description: t.summary } });
  };

  return (
    <div className="board-page market automation">
      <div className="board-head">
        <span className="board-icon automation"><Icon name="bolt" /></span>
        <div>
          <h2>Automation</h2>
          <p className="meta">
            Rules that do the routine work: <b>when</b> something happens, <b>if</b> the item matches a TQL condition, <b>then</b> edit it, create
            an item or send a message. Scheduled rules check SLAs.
          </p>
        </div>
        {admin && (
          <button className="primary" style={{ marginLeft: 'auto' }} onClick={() => setEditing({ rule: { name: '', projects: [], trigger: { on: 'item.created' }, condition: '', actions: [blankAction('set', installs)] } })}>
            <Icon name="plus" /> Create rule
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}

      <table className="rules">
        <thead>
          <tr><th style={{ width: 70 }}>On</th><th>Rule</th><th>Projects</th><th>Last run</th><th style={{ textAlign: 'right' }}>Runs</th></tr>
        </thead>
        <tbody>
          {rules?.length === 0 && (
            <tr><td colSpan={5} className="meta empty-row">No rules yet. Start from a template below, or create one.</td></tr>
          )}
          {rules?.map((r) => (
            <tr key={r.id} className={r.enabled ? '' : 'off'} onClick={() => setEditing({ id: r.id, rule: r })}>
              <td onClick={(e) => e.stopPropagation()}>
                <label className="app-switch">
                  <input type="checkbox" className="switch-input" checked={r.enabled} disabled={!admin}
                    onChange={(e) => api.updateRule(r.id, { enabled: e.target.checked }).then(load, (err) => setError((err as Error).message))} />
                </label>
              </td>
              <td>
                <b>{r.name}</b>
                <div className="rule-flow">
                  <span className="rstep when">When</span> {tr(r.summary)}
                  {r.condition && <><span className="rstep if">If</span> <code>{r.condition}</code></>}
                  <span className="rstep then">Then</span> {r.actions.map((a) => then(a, installs)).join('; ')}
                </div>
              </td>
              <td className="meta">{r.projects.length ? r.projects.join(', ') : 'All'}</td>
              <td>
                {r.lastRun ? (
                  <span className={`ddot ${r.lastRun.status === 'done' ? 'delivered' : 'failed'}`} title={r.lastRun.error ?? ''}>
                    {r.lastRun.status === 'done' ? 'Ran' : 'Failed'}{r.lastRun.ref ? ` on ${r.lastRun.ref}` : ''} · {ago(r.lastRun.at)}
                  </span>
                ) : (
                  <span className="ddot">Not run yet</span>
                )}
              </td>
              <td className="meta" style={{ textAlign: 'right' }}>{r.runs}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {admin && (
        <>
          <h3 className="section-title">Start from a template</h3>
          <div className="app-grid">
            {library.map((t) => (
              <button key={t.id} className="app-card template" onClick={() => fromTemplate(t)}>
                <div className="app-card-head">
                  <span className={`tpl-icon ${t.group.toLowerCase()}`}><Icon name={t.group === 'SLA' ? 'clock' : t.group === 'Messages' ? 'chat' : t.group === 'Testing' ? 'check' : 'bolt'} /></span>
                  <div>
                    <b>{t.rule.name}</b>
                    <span className="meta">{tr(t.group)}{t.needsApp ? ' · uses an installed app' : ''}</span>
                  </div>
                </div>
                <p>{t.summary}</p>
              </button>
            ))}
          </div>
        </>
      )}

      {editing && (
        <RuleDrawer
          api={api}
          admin={admin}
          id={editing.id}
          initial={editing.rule}
          installs={installs}
          variables={variables}
          onClose={() => setEditing(null)}
          onSaved={(r) => (load(), setEditing({ id: r.id, rule: r }))}
          onRemoved={() => (load(), setEditing(null))}
        />
      )}
    </div>
  );
}

function RuleDrawer({ api, admin, id, initial, installs, variables, onClose, onSaved, onRemoved }: {
  api: Api; admin: boolean; id?: string; initial: RuleInput; installs: AppInstall[]; variables: string[];
  onClose: () => void; onSaved: (r: AutomationRule) => void; onRemoved: () => void;
}) {
  const [rule, setRule] = useState<RuleInput>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [runs, setRuns] = useState<RuleRun[] | null>(null);
  const [ref, setRef] = useState('');
  useEffect(() => setRule(initial), [initial]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const loadRuns = useCallback(() => void (id && api.ruleRuns(id).then(setRuns, () => {})), [api, id]);
  useEffect(() => {
    if (!id) return;
    loadRuns();
    const t = setInterval(loadRuns, 4000);
    return () => clearInterval(t);
  }, [id, loadRuns]);

  const onItem = ITEM_TRIGGERS.includes(rule.trigger.on);
  const setAction = (i: number, a: RuleAction) => setRule({ ...rule, actions: rule.actions.map((x, j) => (j === i ? a : x)) });
  const t = rule.trigger;

  const save = async () => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const body = clean(rule);
      const saved = id ? await api.updateRule(id, body) : await api.createRule(body);
      setNote(tr('Saved.'));
      onSaved(saved);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="drawer-back" onClick={onClose}>
      <aside className="app-drawer rule-drawer" role="dialog" aria-label={rule.name || 'New rule'} onClick={(e) => e.stopPropagation()}>
        <header>
          <span className="board-icon automation small"><Icon name="bolt" /></span>
          <div>
            <h2>{id ? rule.name : 'New rule'}</h2>
            <span className="meta">{rule.description || 'When this happens, if it matches, then do that.'}</span>
          </div>
          <button className="ghost icon" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </header>

        <fieldset className="rule-form" disabled={!admin}>
          <label>
            Name
            <input value={rule.name} maxLength={80} placeholder="Close the parent when all subtasks are done" onChange={(e) => setRule({ ...rule, name: e.target.value })} />
          </label>
          <h5>In</h5>
          <ProjectPicker api={api} value={rule.projects} onChange={(projects) => setRule({ ...rule, projects })} />

          <div className="rule-block when">
            <span className="rstep when">When</span>
            <select value={t.on} aria-label="Trigger" onChange={(e) => setRule({ ...rule, trigger: defaultTrigger(e.target.value as RuleTrigger['on']) })}>
              {TRIGGERS.map((x) => <option key={x.on} value={x.on}>{x.label}</option>)}
            </select>
            <span className="meta">{TRIGGERS.find((x) => x.on === t.on)?.hint}</span>
            {t.on === 'item.transitioned' && (
              <label>
                To status <span className="meta">(a status such as "Ready for QA", or a stage such as done; empty means any)</span>
                <input value={t.to} placeholder="done" onChange={(e) => setRule({ ...rule, trigger: { ...t, to: e.target.value } })} />
              </label>
            )}
            {t.on === 'item.changed' && (
              <div className="project-picker">
                {FIELDS.map((f) => (
                  <label key={f} className="check">
                    <input type="checkbox" checked={t.fields.includes(f)}
                      onChange={(e) => setRule({ ...rule, trigger: { ...t, fields: e.target.checked ? [...t.fields, f] : t.fields.filter((x) => x !== f) } })} />
                    {f.replace(/_/g, ' ')}
                  </label>
                ))}
              </div>
            )}
            {t.on === 'run.completed' && (
              <label className="check">
                <input type="checkbox" checked={t.onlyFailed} onChange={(e) => setRule({ ...rule, trigger: { ...t, onlyFailed: e.target.checked } })} />
                Only runs with failures
              </label>
            )}
            {t.on === 'schedule' && (
              <>
                <label>
                  Every
                  <select value={t.every} onChange={(e) => setRule({ ...rule, trigger: { ...t, every: e.target.value as '15m' | 'hour' | 'day' } })}>
                    <option value="15m">15 minutes</option>
                    <option value="hour">hour</option>
                    <option value="day">day</option>
                  </select>
                </label>
                <label>
                  Items matching (TQL)
                  <textarea rows={2} value={t.query} spellCheck={false} placeholder="status = in_review AND statuschanged <= -2d"
                    onChange={(e) => setRule({ ...rule, trigger: { ...t, query: e.target.value } })} />
                  <span className="meta">SLA fields: <code>created</code>, <code>statuschanged</code>, <code>due</code> with <code>-4h</code>, <code>-2d</code> or <code>+1d</code>.</span>
                </label>
              </>
            )}
          </div>

          {onItem && (
            <div className="rule-block if">
              <span className="rstep if">If</span>
              <label>
                The item matches (TQL, optional)
                <input value={rule.condition} spellCheck={false} placeholder="type = bug AND severity = critical" onChange={(e) => setRule({ ...rule, condition: e.target.value })} />
              </label>
            </div>
          )}

          {rule.actions.map((a, i) => (
            <div key={i} className="rule-block then">
              <span className="rstep then">{i === 0 ? 'Then' : 'And'}</span>
              <div className="rule-row">
                <select value={a.do} aria-label="Action" onChange={(e) => setAction(i, blankAction(e.target.value as RuleAction['do'], installs))}>
                  {ACTIONS.filter((x) => onItem || x.do !== 'set').map((x) => <option key={x.do} value={x.do}>{x.label}</option>)}
                </select>
                {rule.actions.length > 1 && (
                  <button type="button" className="ghost icon" aria-label="Remove action" onClick={() => setRule({ ...rule, actions: rule.actions.filter((_, j) => j !== i) })}>
                    <Icon name="close" />
                  </button>
                )}
              </div>
              <ActionFields action={a} installs={installs} onItem={onItem} onChange={(x) => setAction(i, x)} />
            </div>
          ))}
          {rule.actions.length < 5 && (
            <button type="button" className="add-action" onClick={() => setRule({ ...rule, actions: [...rule.actions, blankAction(onItem ? 'set' : 'notify', installs)] })}>
              <Icon name="plus" /> Add an action
            </button>
          )}
          <p className="meta vars">Titles and messages can use {variables.map((v) => <code key={v}>{`{{${v}}}`}</code>)}</p>
        </fieldset>

        {error && <p className="error">{error}</p>}
        {note && <p className="ok-note">{note}</p>}
        {admin && (
          <div className="app-actions">
            <button className="primary" disabled={busy || !rule.name.trim()} onClick={save}>{id ? 'Save rule' : 'Turn it on'}</button>
            {id && (
              <button className="ghost danger" disabled={busy} onClick={() => api.removeRule(id).then(onRemoved, (e) => setError((e as Error).message))}>
                Delete
              </button>
            )}
          </div>
        )}

        {id && (
          <>
            <h4>Audit log</h4>
            {admin && (
              <form className="run-now" onSubmit={async (e) => {
                e.preventDefault();
                setError('');
                try {
                  await api.runRule(id, t.on === 'schedule' ? undefined : ref.trim());
                  loadRuns();
                } catch (err) {
                  setError((err as Error).message);
                }
              }}>
                {t.on === 'schedule' ? (
                  <button>Run now</button>
                ) : onItem ? (
                  <>
                    <input value={ref} placeholder="WEB-12" aria-label="Item to run on" onChange={(e) => setRef(e.target.value)} />
                    <button disabled={!ref.trim()}>Run on this item</button>
                  </>
                ) : null}
              </form>
            )}
            <table className="deliveries">
              <thead><tr><th>When</th><th>Trigger</th><th>Result</th></tr></thead>
              <tbody>
                {runs?.length === 0 && <tr><td colSpan={3} className="meta">Nothing yet. Each time the rule acts, it shows here.</td></tr>}
                {runs?.map((r) => (
                  <tr key={r.id}>
                    <td className="meta">{ago(r.at)}</td>
                    <td>{RAN_BY[r.trigger] ?? r.trigger}{r.ref && <code> {r.ref}</code>}</td>
                    <td>
                      <span className={`pill ${r.status === 'done' ? 'passed' : r.status === 'failed' ? 'failed' : ''}`}>{r.status === 'no_match' ? 'no match' : r.status}</span>
                      <span className="meta"> {r.ms} ms</span>
                      {r.actions.map((a, i) => <div key={i} className="run-action"><b>{a.target}</b> {a.result}</div>)}
                      {r.error && <div className="error small">{r.error}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </aside>
    </div>
  );
}

function ActionFields({ action: a, installs, onItem, onChange }: {
  action: RuleAction; installs: AppInstall[]; onItem: boolean; onChange: (a: RuleAction) => void;
}) {
  if (a.do === 'set') {
    const f = a.fields;
    const setF = (patch: Partial<RuleSetFields>) => onChange({ ...a, fields: { ...f, ...patch } });
    return (
      <div className="rule-grid">
        <label>
          Change
          <select value={a.target} onChange={(e) => onChange({ ...a, target: e.target.value as 'item' | 'parent' })}>
            <option value="item">This item</option>
            <option value="parent">Its parent</option>
          </select>
        </label>
        <label>
          Only if it matches (TQL)
          <input value={a.if} spellCheck={false} placeholder={a.target === 'parent' ? 'subtasksdone = true' : ''} onChange={(e) => onChange({ ...a, if: e.target.value })} />
        </label>
        <label className="check-line" title="Skip when the item is already at or past the new status, so a roll-up never undoes later work">
          <input type="checkbox" checked={!!a.forwardOnly} onChange={(e) => onChange({ ...a, forwardOnly: e.target.checked || undefined })} /> Only move forward
        </label>
        <label>
          Stage
          <select value={f.status ?? ''} onChange={(e) => setF({ status: e.target.value || undefined })}>
            <option value="">Keep</option>
            {STAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label>
          Or status by name
          <input value={f.state ?? ''} placeholder="Ready for QA" onChange={(e) => setF({ state: e.target.value || undefined })} />
        </label>
        <label>
          Priority
          <select value={f.priority ?? ''} onChange={(e) => setF({ priority: e.target.value || undefined })}>
            <option value="">Keep</option>
            {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <label>
          Severity
          <select value={f.severity ?? ''} onChange={(e) => setF({ severity: e.target.value || undefined })}>
            <option value="">Keep</option>
            {SEVERITIES.map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <label>
          Assignee
          <input value={f.assignee ?? ''} placeholder="email, trigger or unassigned" onChange={(e) => setF({ assignee: e.target.value || undefined })} />
        </label>
        <label>
          Add labels
          <input value={(f.addLabels ?? []).join(', ')} placeholder="hotfix" onChange={(e) => setF({ addLabels: list(e.target.value) })} />
        </label>
        <label>
          Remove labels
          <input value={(f.removeLabels ?? []).join(', ')} onChange={(e) => setF({ removeLabels: list(e.target.value) })} />
        </label>
      </div>
    );
  }
  if (a.do === 'create') {
    return (
      <div className="rule-grid">
        <label>
          Type
          <select value={a.type} onChange={(e) => onChange({ ...a, type: e.target.value })}>
            {['task', 'story', 'bug', 'epic'].map((x) => <option key={x}>{x}</option>)}
          </select>
        </label>
        <label>
          Issue type <span className="meta">(optional)</span>
          <input value={a.issueType ?? ''} placeholder="Subtask" onChange={(e) => onChange({ ...a, issueType: e.target.value || undefined })} />
        </label>
        <label className="wide">
          Title
          <input value={a.title} placeholder="Write tests for {{ref}}: {{title}}" onChange={(e) => onChange({ ...a, title: e.target.value })} />
        </label>
        <label className="wide">
          Description
          <textarea rows={2} value={a.description ?? ''} onChange={(e) => onChange({ ...a, description: e.target.value || undefined })} />
        </label>
        {a.type === 'bug' && (
          <label>
            Severity
            <select value={a.severity ?? 'major'} onChange={(e) => onChange({ ...a, severity: e.target.value })}>
              {SEVERITIES.map((p) => <option key={p}>{p}</option>)}
            </select>
          </label>
        )}
        <label>
          Labels
          <input value={(a.labels ?? []).join(', ')} onChange={(e) => onChange({ ...a, labels: list(e.target.value) })} />
        </label>
        {onItem && (
          <label className="check wide">
            <input type="checkbox" checked={a.underItem} onChange={(e) => onChange({ ...a, underItem: e.target.checked })} />
            Put it under the trigger item
          </label>
        )}
      </div>
    );
  }
  return (
    <div className="rule-grid">
      <label className="wide">
        Through
        {installs.length ? (
          <select value={a.installId} onChange={(e) => onChange({ ...a, installId: e.target.value })}>
            {!a.installId && <option value="">Pick an installed app</option>}
            {installs.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.appName})</option>)}
          </select>
        ) : (
          <span className="meta">Install Slack, Teams or a webhook on the Apps page first.</span>
        )}
      </label>
      <label className="wide">
        Message
        <textarea rows={2} value={a.message} onChange={(e) => onChange({ ...a, message: e.target.value })} />
      </label>
    </div>
  );
}

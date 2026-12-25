import { tr } from './i18n';
import { useCallback, useEffect, useState } from 'react';
import type { Api, CheckOptions, IssueType, ProjectRole, WorkflowTransitions } from './api';
import { ListInput, MultiPick } from './Pickers';

type Rules = Record<string, { roles: string[]; checks: string[]; options: CheckOptions }>;
/** A move's conditions: only these issue types, labels and roles may take it. Empty means anyone. */
interface Move {
  itemTypes: string[];
  labels: string[];
  roles: string[];
}
const NO_CONDITIONS: Move = { itemTypes: [], labels: [], roles: [] };
const hasConditions = (m: Move | undefined) => !!m && (m.itemTypes.length > 0 || m.labels.length > 0 || m.roles.length > 0);

/**
 * Project settings > Workflow > Transitions: which status can move to which and on what
 * conditions (issue types, labels, roles), and what must be true before an item enters each
 * status, like the conditions and validators of a Jira workflow.
 */
export function TransitionsEditor({ api, projectKey }: { api: Api; projectKey: string }) {
  const [data, setData] = useState<WorkflowTransitions | null>(null);
  const [roles, setRoles] = useState<ProjectRole[]>([]);
  const [types, setTypes] = useState<IssueType[]>([]);
  const [enforced, setEnforced] = useState(false);
  const [moves, setMoves] = useState<Map<string, Move>>(new Map());
  // Moves whose conditions are open for editing, even before any is set.
  const [editing, setEditing] = useState<string[]>([]);
  const [rules, setRules] = useState<Rules>({});
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const reset = useCallback((d: WorkflowTransitions) => {
    setData(d);
    setEnforced(d.enforced);
    setMoves(
      new Map(d.transitions.map((t) => [`${t.from}>${t.to}`, { itemTypes: t.item_types ?? [], labels: t.labels ?? [], roles: t.roles ?? [] }])),
    );
    setEditing([]);
    setRules(Object.fromEntries(d.states.map((s) => [s.id, { roles: s.enter_roles, checks: s.enter_checks, options: s.options ?? {} }])));
  }, []);
  useEffect(() => {
    api.transitions(projectKey).then(reset, (e) => setError(e.message));
    api.projectAccess(projectKey).then((a) => setRoles(a.roles), () => setRoles([]));
    api.issueTypes(projectKey).then(setTypes, () => setTypes([]));
  }, [api, projectKey, reset]);
  if (!data) return error ? <p className="error">{error}</p> : null;

  const ladder = data.states.filter((s) => !s.side);
  const sides = data.states.filter((s) => s.side);
  const nameOf = (id: string) => data.states.find((s) => s.id === id)?.name ?? '?';
  const typeOptions = types.map((t) => ({ id: t.id, name: tr(t.name) }));
  const subtaskTypes = types.filter((t) => t.subtask).map((t) => ({ id: t.id, name: tr(t.name) }));
  const roleOptions = roles.map((r) => ({ id: r.id, name: tr(r.name) }));

  const toggle = (from: string, to: string) => {
    const k = `${from}>${to}`;
    const next = new Map(moves);
    if (next.has(k)) next.delete(k);
    else next.set(k, NO_CONDITIONS);
    setMoves(next);
  };
  const setMove = (k: string, m: Move) => setMoves(new Map(moves).set(k, m));
  const all = () =>
    setMoves(new Map(ladder.flatMap((f) => ladder.filter((t) => t.id !== f.id).map((t) => [`${f.id}>${t.id}`, moves.get(`${f.id}>${t.id}`) ?? NO_CONDITIONS]))));
  // The usual path: each status to the next, and back one step. Side statuses need no moves.
  const linear = () =>
    setMoves(
      new Map(
        ladder.flatMap((s, i) =>
          [
            ...(i + 1 < ladder.length ? [`${s.id}>${ladder[i + 1].id}`] : []),
            ...(i > 0 ? [`${s.id}>${ladder[i - 1].id}`] : []),
          ].map((k) => [k, moves.get(k) ?? NO_CONDITIONS] as [string, Move]),
        ),
      ),
    );
  const rule = (stateId: string) => rules[stateId] ?? { roles: [], checks: [], options: {} };
  const flip = (stateId: string, field: 'roles' | 'checks', value: string) => {
    const cur = rule(stateId);
    const list = cur[field].includes(value) ? cur[field].filter((x) => x !== value) : [...cur[field], value];
    setRules({ ...rules, [stateId]: { ...cur, [field]: list } });
  };
  const setOption = (stateId: string, key: keyof CheckOptions, value: string[]) => {
    const cur = rule(stateId);
    setRules({ ...rules, [stateId]: { ...cur, options: { ...cur.options, [key]: value } } });
  };
  const save = async () => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const transitions = [...moves].map(([k, m]) => {
        const [from, to] = k.split('>');
        return { from, to, labels: m.labels, itemTypes: m.itemTypes, roles: m.roles };
      });
      reset(await api.setTransitions(projectKey, { enforced, transitions, rules }));
      setNote(tr(enforced ? 'Saved. Items now move only along these transitions.' : 'Saved. Transitions are off, so items move freely.'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const conditioned = [...moves.keys()].filter((k) => hasConditions(moves.get(k)) || editing.includes(k));
  const addable = [...moves.keys()].filter((k) => !conditioned.includes(k));

  return (
    <section className="tile wide transitions">
      <h3>Transitions</h3>
      <p className="meta">
        Which status an item can move to from each status, who may move it there, and what must be true first. Moves on the board, in
        the item panel, from the CLI, agents and automation all follow them.
      </p>
      <label className="enforce">
        <input type="checkbox" checked={enforced} onChange={(e) => setEnforced(e.target.checked)} /> Enforce transitions in this project
        <span className="meta"> (off: any status can move to any other)</span>
      </label>

      <div className="perm-scroll">
        <table className="perm-grid tr-grid">
          <thead>
            <tr>
              <th className="perm-name">From ↓ / To →</th>
              {ladder.map((s) => (
                <th key={s.id}>
                  <i className={`stage-dot ${s.stage}`} /> {tr(s.name)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.states.map((f) => (
              <tr key={f.id} className={f.side ? 'side-row' : ''}>
                <td className="perm-name">
                  <i className={`stage-dot ${f.stage}`} /> <b>{tr(f.name)}</b>
                  {f.side && <span className="meta"> side: back to where it came from, plus</span>}
                </td>
                {ladder.map((t) => {
                  const k = `${f.id}>${t.id}`;
                  return (
                    <td key={t.id} className="perm-cell">
                      {f.id === t.id ? (
                        <span className="meta">—</span>
                      ) : (
                        <>
                          <input
                            type="checkbox"
                            aria-label={`${f.name} to ${t.name}`}
                            checked={moves.has(k)}
                            disabled={!enforced}
                            onChange={() => toggle(f.id, t.id)}
                          />
                          {hasConditions(moves.get(k)) && (
                            <i className="cond-dot" title="This move has conditions (see below)" aria-label="has conditions" />
                          )}
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sides.length > 0 && (
        <p className="meta">
          Side statuses ({sides.map((s) => s.name).join(', ')}) are open from every status, and an item in one can always go back to the status
          it came from.
        </p>
      )}
      <div className="actions">
        <button disabled={!enforced} onClick={linear}>
          Step by step
        </button>
        <button disabled={!enforced} onClick={all}>
          Allow every move
        </button>
        <button disabled={!enforced} onClick={() => setMoves(new Map())}>
          Clear
        </button>
      </div>

      <h4>Conditions on moves</h4>
      <p className="meta">
        Limit one move to some issue types (stories take In Progress → Ready for Dev Review, subtasks take In Progress → Done), to items
        with a label (only "Internal" work skips UAT), or to some roles (only QA verifies a fix).
      </p>
      <div className="move-conds">
        {conditioned.map((k) => {
          const [from, to] = k.split('>');
          const m = moves.get(k) ?? NO_CONDITIONS;
          return (
            <div key={k} className="move-cond">
              <b className="move-name">
                {nameOf(from)} → {nameOf(to)}
              </b>
              <span className="meta">Types</span>
              <MultiPick label="Issue types" options={typeOptions} value={m.itemTypes} none="All types" disabled={!enforced} onChange={(itemTypes) => setMove(k, { ...m, itemTypes })} />
              <span className="meta">Labels</span>
              <ListInput key={`${k}-labels`} label="Labels" placeholder="any item" value={m.labels} disabled={!enforced} onChange={(labels) => setMove(k, { ...m, labels })} />
              <span className="meta">Who</span>
              <MultiPick label="Roles" options={roleOptions} value={m.roles} none="Anyone" disabled={!enforced} onChange={(r) => setMove(k, { ...m, roles: r })} />
              <button
                className="link"
                disabled={!enforced}
                onClick={() => (setMove(k, NO_CONDITIONS), setEditing(editing.filter((x) => x !== k)))}
              >
                No conditions
              </button>
            </div>
          );
        })}
        {enforced && addable.length > 0 && (
          <select value="" aria-label="Add conditions to a move" onChange={(e) => e.target.value && setEditing([...editing, e.target.value])}>
            <option value="">+ Add conditions to a move</option>
            {addable.map((k) => (
              <option key={k} value={k}>
                {nameOf(k.split('>')[0])} → {nameOf(k.split('>')[1])}
              </option>
            ))}
          </select>
        )}
        {!conditioned.length && !enforced && <p className="meta">Turn on enforcement to set conditions.</p>}
      </div>

      <h4>Entering a status</h4>
      <p className="meta">Who may move items into each status, and what must be true of the item first. Empty means anyone who can transition items.</p>
      <div className="enter-rules">
        {data.states.map((s) => {
          const r = rule(s.id);
          const ins = [...moves.keys()].filter((k) => k.endsWith(`>${s.id}`)).map((k) => nameOf(k.split('>')[0]));
          const on = (c: string) => r.checks.includes(c);
          return (
            <div key={s.id} className="enter-rule">
              <div className="enter-head">
                <i className={`stage-dot ${s.stage}`} /> <b>{tr(s.name)}</b>
                {enforced && <span className="meta"> from {s.side ? 'any status' : ins.length ? ins.join(', ') : 'nowhere'}</span>}
              </div>
              <div className="chips">
                <span className="meta">Who:</span>
                {roles.map((role) => (
                  <label key={role.id} className={`chip ${r.roles.includes(role.id) ? 'on' : ''}`}>
                    <input type="checkbox" disabled={!enforced} checked={r.roles.includes(role.id)} onChange={() => flip(s.id, 'roles', role.id)} />
                    {tr(role.name)}
                  </label>
                ))}
              </div>
              <div className="chips">
                <span className="meta">Only when:</span>
                {data.checks.map((c) => (
                  <label key={c.id} className={`chip ${on(c.id) ? 'on' : ''}`}>
                    <input type="checkbox" disabled={!enforced} checked={on(c.id)} onChange={() => flip(s.id, 'checks', c.id)} />
                    {c.label}
                  </label>
                ))}
              </div>
              {(on('subtasks_done') || on('link_present') || on('fields_set') || on('checklist_done')) && (
                <div className="check-opts">
                  {on('subtasks_done') && (
                    <span className="check-opt">
                      <span className="meta">Subtasks counted:</span>
                      <MultiPick label="Subtask types" options={subtaskTypes} value={r.options.subtaskTypes ?? []} none="All subtasks" disabled={!enforced} onChange={(v) => setOption(s.id, 'subtaskTypes', v)} />
                      <span className="meta">except titles starting</span>
                      <ListInput key={`${s.id}-skip`} label="Skip subtasks whose title starts with" placeholder="[PROD]" value={r.options.skipTitles ?? []} disabled={!enforced} onChange={(v) => setOption(s.id, 'skipTitles', v)} />
                    </span>
                  )}
                  {on('link_present') && (
                    <span className="check-opt">
                      <span className="meta">Link:</span>
                      <MultiPick label="Links" options={data.linkLabels.map((l) => ({ id: l, name: tr(l) }))} value={r.options.links ?? []} none="Any link" disabled={!enforced} onChange={(v) => setOption(s.id, 'links', v)} />
                    </span>
                  )}
                  {on('fields_set') && (
                    <span className="check-opt">
                      <span className="meta">Fields:</span>
                      <MultiPick label="Fields" options={data.fields.map((f) => ({ ...f, name: tr(f.name) }))} value={r.options.fields ?? []} none="Pick fields" disabled={!enforced} onChange={(v) => setOption(s.id, 'fields', v)} />
                    </span>
                  )}
                  {on('checklist_done') && (
                    <span className="check-opt">
                      <span className="meta">Checklists:</span>
                      <MultiPick label="Checklists" options={data.checklists} value={r.options.checklists ?? []} none="Every checklist of its type" disabled={!enforced} onChange={(v) => setOption(s.id, 'checklists', v)} />
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="actions">
        <span className="spacer" />
        <button onClick={() => reset(data)} disabled={busy}>
          Cancel
        </button>
        <button className="primary" disabled={busy} onClick={save}>
          {busy ? 'Saving…' : 'Save transitions'}
        </button>
      </div>
      {note && <p className="meta ok">{note}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

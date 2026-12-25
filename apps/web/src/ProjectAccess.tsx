import { locale, tr } from './i18n';
import { useCallback, useEffect, useState } from 'react';
import type { AccessCheck, Api, Group, Member, Permission, ProjectAccess, ProjectRole } from './api';

const avatarColor = (s: string) => `hsl(${[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)} 55% 45%)`;
const initials = (s: string) =>
  s
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');

/** Loads a project's access settings and runs changes against them, keeping one error and note line. */
function useAccess(api: Api, projectKey: string) {
  const [data, setData] = useState<ProjectAccess | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.projectAccess(projectKey).then(setData, (e) => setError(e.message)), [api, projectKey]);
  useEffect(() => {
    load();
  }, [load]);
  const run = async (fn: () => Promise<ProjectAccess>, done: string) => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      setData(await fn());
      setNote(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { data, error, note, busy, run };
}

const day = (at: string) => new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
/** The last moment of a picked day, here; and back, for the date box. */
const endOf = (d: string) => (d ? new Date(`${d}T23:59:59`).toISOString() : null);
const dateOf = (at: string | null) => {
  if (!at) return '';
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const Avatar = ({ name }: { name: string }) => (
  <span className="avatar sm" style={{ background: avatarColor(name) }}>
    {initials(name)}
  </span>
);

/** Who may open the project and what they may do there, in one sentence, with the rule that decided. */
function CheckAccess({ api, projectKey, people, labels, stamp }: {
  api: Api; projectKey: string; people: Member[]; labels: ProjectAccess['permissions']; stamp: unknown;
}) {
  const [who, setWho] = useState('');
  const [answer, setAnswer] = useState<AccessCheck | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!who) return setAnswer(null);
    let live = true;
    setError('');
    api.checkAccess(projectKey, who).then((a) => live && setAnswer(a), (e) => live && (setAnswer(null), setError((e as Error).message)));
    return () => {
      live = false;
    };
  }, [api, projectKey, who, stamp]);
  return (
    <div className="access-check">
      <label>
        <b>Why can someone get in, or not?</b>{' '}
        <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Check access of">
          <option value="">Pick a person</option>
          {people.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name || m.email}
            </option>
          ))}
        </select>
      </label>
      {error && <p className="error">{error}</p>}
      {answer && (
        <div className={`access-answer ${answer.canOpen ? 'yes' : 'no'}`} role="status">
          <b>{answer.canOpen ? 'Can open this project.' : "Can't open this project."}</b>{' '}
          {answer.expiresAt ? answer.reason.replace(answer.expiresAt.slice(0, 10), day(answer.expiresAt)) : answer.reason}
          {answer.canOpen && (
            <ul>
              {labels.map((p) => {
                const yes = answer.permissions.includes(p.id);
                return (
                  <li key={p.id} className={yes ? 'yes' : 'no'}>
                    <span aria-hidden="true">{yes ? '✓' : '✕'}</span> {tr(p.label)}
                    <span className="sr-only">{yes ? ': yes' : ': no'}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Project settings > People: the people and groups in the project, with which role and until when,
 * who is blocked, and whether everyone else in the workspace gets in (open) or not (private).
 */
export function ProjectPeople({ api, projectKey }: { api: Api; projectKey: string }) {
  const { data, error, note, busy, run } = useAccess(api, projectKey);
  const [workspace, setWorkspace] = useState<Member[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [projects, setProjects] = useState<{ key: string; name: string }[]>([]);
  const [add, setAdd] = useState({ who: '', roleId: '', until: '' });
  const [copyFrom, setCopyFrom] = useState('');
  const [filter, setFilter] = useState('');
  useEffect(() => {
    api.members().then(setWorkspace, () => setWorkspace([]));
    api.groups().then(setGroups, () => setGroups([]));
    api.projects().then(setProjects, () => setProjects([]));
  }, [api]);
  if (!data) return error ? <p className="error">{error}</p> : null;

  const admin = !!data.me?.permissions.includes('administer');
  const roleName = (id: string | null) => tr(data.roles.find((r) => r.id === id)?.name ?? 'none');
  const outside = workspace.filter((m) => m.role !== 'owner' && !data.members.some((p) => p.user_id === m.id));
  const otherGroups = groups.filter((g) => !data.groups.some((x) => x.group_id === g.id));
  const has = (s: string) => s.toLowerCase().includes(filter.trim().toLowerCase());
  const shown = data.members.filter((m) => has(`${m.name} ${m.email}`));
  const shownGroups = data.groups.filter((g) => has(g.name));
  const owners = workspace.filter((m) => m.role === 'owner' && !data.members.some((p) => p.user_id === m.id) && has(`${m.name} ${m.email}`));
  const today = dateOf(new Date().toISOString());

  const grant = (who: string, body: { roleId: string; expiresAt?: string | null }) => {
    const [kind, id] = who.split(':');
    return kind === 'group' ? api.setProjectGroup(projectKey, id, body) : api.setProjectMember(projectKey, id, body);
  };
  const rolePick = (who: string, name: string, roleId: string | null) =>
    admin ? (
      <select
        value={roleId ?? ''}
        aria-label={`Role of ${name}`}
        disabled={busy}
        onChange={(e) => run(() => grant(who, { roleId: e.target.value }), tr(`${name} is now ${roleName(e.target.value)}.`))}
      >
        {roleId === null && <option value="">Blocked</option>}
        {data.roles.map((r) => (
          <option key={r.id} value={r.id}>
            {tr(r.name)}
          </option>
        ))}
      </select>
    ) : (
      <span className="role-pill">{roleId === null ? 'Blocked' : roleName(roleId)}</span>
    );
  const untilPick = (who: string, name: string, roleId: string, at: string | null, ended: boolean) => (
    <>
      {admin ? (
        <input
          type="date"
          key={at ?? 'none'}
          defaultValue={dateOf(at)}
          min={today}
          disabled={busy}
          aria-label={`${name} has access until`}
          onBlur={(e) => {
            const v = e.target.value;
            if (v === dateOf(at)) return;
            run(() => grant(who, { roleId, expiresAt: endOf(v) }), tr(v ? `${name} has access until ${day(endOf(v)!)}.` : `${name}'s access has no end date now.`));
          }}
        />
      ) : (
        <span className="meta">{at ? day(at) : 'No end date'}</span>
      )}
      {ended && <span className="access-tag no">Ended</span>}
    </>
  );

  return (
    <section className="tile wide access">
      <h3>People</h3>
      <p className="meta">
        Nobody opens this project unless something here lets them in. Only workspace owners always can. When several rules fit one person,
        the most specific wins: their own row, then their groups, then open access.
      </p>

      <div className="access-mode">
        <label className={`mode-card ${data.access === 'private' ? 'on' : ''}`}>
          <input
            type="radio"
            name="access"
            disabled={!admin || busy}
            checked={data.access === 'private'}
            onChange={() => run(() => api.setProjectAccess(projectKey, { access: 'private' }), tr('Only the people and groups listed can get in now.'))}
          />
          <b>Private</b>
          <span className="meta">Only the people and groups below get in. For everyone else, workspace admins too, the project doesn't exist.</span>
        </label>
        <label className={`mode-card ${data.access === 'open' ? 'on' : ''}`}>
          <input
            type="radio"
            name="access"
            disabled={!admin || busy}
            checked={data.access === 'open'}
            onChange={() => run(() => api.setProjectAccess(projectKey, { access: 'open' }), tr('Everyone in the workspace can now get in.'))}
          />
          <b>Open</b>
          <span className="meta">
            Everyone in the workspace gets in with the{' '}
            <select
              value={data.defaultRoleId ?? ''}
              disabled={!admin || busy}
              aria-label="Default role"
              onChange={(e) => run(() => api.setProjectAccess(projectKey, { defaultRoleId: e.target.value }), tr('Default role changed.'))}
            >
              {data.roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {tr(r.name)}
                </option>
              ))}
            </select>{' '}
            role, unless a row below says otherwise.
          </span>
        </label>
      </div>

      {admin && (
        <div className="access-add">
          <select value={add.who} aria-label="Person or group" onChange={(e) => setAdd({ ...add, who: e.target.value })}>
            <option value="">Add a person or group…</option>
            {otherGroups.length > 0 && (
              <optgroup label="Groups">
                {otherGroups.map((g) => (
                  <option key={g.id} value={`group:${g.id}`}>
                    {g.name} ({g.people} {g.people === 1 ? 'person' : 'people'})
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="People">
              {outside.map((m) => (
                <option key={m.id} value={`person:${m.id}`}>
                  {m.name || m.email} ({m.email})
                </option>
              ))}
            </optgroup>
          </select>
          <select value={add.roleId} aria-label="Role" onChange={(e) => setAdd({ ...add, roleId: e.target.value })}>
            <option value="">Role…</option>
            {data.roles.map((r) => (
              <option key={r.id} value={r.id}>
                {tr(r.name)}
              </option>
            ))}
          </select>
          <label className="access-until">
            Until <input type="date" min={today} value={add.until} onChange={(e) => setAdd({ ...add, until: e.target.value })} aria-label="Until, optional" />
          </label>
          <button
            className="primary"
            disabled={busy || !add.who || !add.roleId}
            onClick={() =>
              run(async () => {
                const r = await grant(add.who, { roleId: add.roleId, expiresAt: endOf(add.until) });
                setAdd({ who: '', roleId: '', until: '' });
                return r;
              }, tr(`Added as ${roleName(add.roleId)}${add.until ? `, until ${day(endOf(add.until)!)}` : ''}.`))
            }
          >
            Add
          </button>
          <span className="spacer" />
          <input className="access-filter" placeholder="Search" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search people and groups" />
        </div>
      )}
      {note && <p className="meta ok" role="status">{note}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <div className="people-scroll">
        <table className="access-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Workspace role</th>
              <th>Project role</th>
              <th>Until</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shownGroups.map((g) => (
              <tr key={g.group_id}>
                <td>
                  <span className="avatar sm grp" aria-hidden="true">
                    {g.people}
                  </span>{' '}
                  <span className="access-who">
                    {g.name}
                    <span className="meta">Group, {g.people} {g.people === 1 ? 'person' : 'people'}</span>
                  </span>
                </td>
                <td />
                <td>{rolePick(`group:${g.group_id}`, g.name, g.role_id)}</td>
                <td>{untilPick(`group:${g.group_id}`, g.name, g.role_id, g.expires_at, g.ended)}</td>
                <td className="right">
                  {admin && (
                    <button className="link danger" disabled={busy} onClick={() => run(() => api.removeProjectGroup(projectKey, g.group_id), tr(`Removed ${g.name}.`))}>
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {shown.map((m) => {
              const isOwner = m.workspace_role === 'owner';
              return (
                <tr key={m.user_id}>
                  <td>
                    <Avatar name={m.name || m.email} />{' '}
                    <span className="access-who">
                      {m.name}
                      <span className="meta">{m.email}</span>
                    </span>
                  </td>
                  <td className="meta">{tr(m.workspace_role)}</td>
                  <td>
                    {isOwner ? <span className="meta">Everything, as workspace owner</span> : rolePick(`person:${m.user_id}`, m.name, m.role_id)}
                    {m.blocked && !isOwner && <span className="access-tag no">Can't get in</span>}
                    {m.workspace_role === 'viewer' && !m.blocked && <span className="meta"> (read only as workspace viewer)</span>}
                  </td>
                  <td>{!isOwner && m.role_id && untilPick(`person:${m.user_id}`, m.name, m.role_id, m.expires_at, m.ended)}</td>
                  <td className="right">
                    {admin && !isOwner && !m.blocked && (
                      <button className="link" disabled={busy} onClick={() => run(() => api.blockProjectMember(projectKey, m.user_id), tr(`${m.name} is blocked from this project.`))}>
                        Block
                      </button>
                    )}
                    {admin && (
                      <button className="link danger" disabled={busy} onClick={() => run(() => api.removeProjectMember(projectKey, m.user_id), tr(m.blocked ? `${m.name} is no longer blocked.` : `Removed ${m.name}.`))}>
                        {m.blocked ? 'Unblock' : 'Remove'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {owners.map((m) => (
              <tr key={m.id} className="implicit">
                <td>
                  <Avatar name={m.name || m.email} />{' '}
                  <span className="access-who">
                    {m.name}
                    <span className="meta">{m.email}</span>
                  </span>
                </td>
                <td className="meta">{tr(m.role)}</td>
                <td className="meta">Everything, as workspace owner</td>
                <td />
                <td />
              </tr>
            ))}
            {data.access === 'open' && (
              <tr className="implicit">
                <td colSpan={2}>
                  <b>Everyone else in the workspace</b>
                </td>
                <td className="meta">{roleName(data.defaultRoleId)}</td>
                <td />
                <td />
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {admin && <CheckAccess api={api} projectKey={projectKey} people={workspace} labels={data.permissions} stamp={data} />}

      {admin && projects.length > 1 && (
        <div className="access-copy">
          <label>
            <b>Copy access from another project</b>{' '}
            <select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} aria-label="Copy access from">
              <option value="">Pick a project</option>
              {projects
                .filter((p) => p.key !== projectKey)
                .map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name} ({p.key})
                  </option>
                ))}
            </select>
          </label>
          {copyFrom && (
            <p>
              This project gets {copyFrom}'s open or private setting, roles, people and groups. Roles with the same name change to match. People
              and groups that are only here stay.{' '}
              <button onClick={() => setCopyFrom('')}>Cancel</button>{' '}
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const r = await api.copyProjectAccess(projectKey, copyFrom);
                    setCopyFrom('');
                    return r;
                  }, tr(`Copied access from ${copyFrom}.`))
                }
              >
                Copy access
              </button>
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Project settings > Permissions: a grid of roles against permissions, like a Jira
 * permission scheme. Roles can be added, renamed and removed.
 */
export function ProjectPermissions({ api, projectKey }: { api: Api; projectKey: string }) {
  const { data, error, note, busy, run } = useAccess(api, projectKey);
  const [edits, setEdits] = useState<Record<string, Permission[]>>({});
  const [adding, setAdding] = useState({ name: '', copyFrom: '' });
  const [removing, setRemoving] = useState<{ role: ProjectRole; moveTo: string } | null>(null);
  if (!data) return error ? <p className="error">{error}</p> : null;

  const admin = !!data.me?.permissions.includes('administer');
  const permsOf = (r: ProjectRole) => edits[r.id] ?? r.permissions;
  const dirty = Object.entries(edits).filter(([id, p]) => {
    const r = data.roles.find((x) => x.id === id);
    return r && [...p].sort().join() !== [...r.permissions].sort().join();
  });
  const toggle = (r: ProjectRole, p: Permission) => {
    const cur = permsOf(r);
    setEdits({ ...edits, [r.id]: cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p] });
  };
  const groups = [...new Set(data.permissions.map((p) => p.group))];

  return (
    <section className="tile wide access">
      <h3>Permissions</h3>
      <p className="meta">
        What each project role can do. Tick a box to grant it. Every role can browse the project. Your role here is{' '}
        <b>{tr(data.me?.role ?? 'none')}</b>.
      </p>
      <div className="perm-scroll">
        <table className="perm-grid">
          <thead>
            <tr>
              <th className="perm-name">Permission</th>
              {data.roles.map((r) => (
                <th key={r.id} title={r.description}>
                  {tr(r.name)}
                  <span className="meta">{[tr(`${r.members} ${r.members === 1 ? 'person' : 'people'}`), r.groups > 0 && tr(`${r.groups} ${r.groups === 1 ? 'group' : 'groups'}`)].filter(Boolean).join(', ')}{r.id === data.defaultRoleId && data.access === 'open' ? ' + everyone' : ''}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => [
              <tr key={g} className="perm-group">
                <td colSpan={data.roles.length + 1}>{tr(g)}</td>
              </tr>,
              ...data.permissions
                .filter((p) => p.group === g)
                .map((p) => (
                  <tr key={p.id}>
                    <td className="perm-name">
                      <b>{tr(p.label)}</b>
                      <span className="meta">{tr(p.help)}</span>
                    </td>
                    {data.roles.map((r) => (
                      <td key={r.id} className="perm-cell">
                        <input
                          type="checkbox"
                          aria-label={`${r.name}: ${p.label}`}
                          checked={permsOf(r).includes(p.id)}
                          disabled={!admin || busy || p.id === 'browse'}
                          onChange={() => toggle(r, p.id)}
                        />
                      </td>
                    ))}
                  </tr>
                )),
            ])}
            {admin && (
              <tr className="perm-actions">
                <td />
                {data.roles.map((r) => (
                  <td key={r.id}>
                    <button className="link danger" disabled={busy} onClick={() => setRemoving({ role: r, moveTo: '' })}>
                      Remove
                    </button>
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {removing && (
        <div className="cmp-remove">
          Remove the <b>{tr(removing.role.name)}</b> role?{' '}
          {removing.role.members + removing.role.groups > 0 && (
            <>
              Its people and groups move to{' '}
              <select value={removing.moveTo} onChange={(e) => setRemoving({ ...removing, moveTo: e.target.value })} aria-label="Move people to">
                <option value="">pick a role</option>
                {data.roles
                  .filter((r) => r.id !== removing.role.id)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {tr(r.name)}
                    </option>
                  ))}
              </select>{' '}
            </>
          )}
          <button onClick={() => setRemoving(null)}>Cancel</button>{' '}
          <button
            className="danger"
            disabled={busy || (removing.role.members + removing.role.groups > 0 && !removing.moveTo)}
            onClick={() =>
              run(async () => {
                const r = await api.removeProjectRole(projectKey, removing.role.id, removing.moveTo || undefined);
                setRemoving(null);
                return r;
              }, tr(`Removed ${removing.role.name}.`))
            }
          >
            Remove role
          </button>
        </div>
      )}

      {admin && (
        <div className="actions">
          <input placeholder="New role, such as Product owner" value={adding.name} maxLength={60} onChange={(e) => setAdding({ ...adding, name: e.target.value })} aria-label="New role name" />
          <select value={adding.copyFrom} onChange={(e) => setAdding({ ...adding, copyFrom: e.target.value })} aria-label="Start from">
            <option value="">starting with Browse only</option>
            {data.roles.map((r) => (
              <option key={r.id} value={r.id}>
                copying {tr(r.name)}
              </option>
            ))}
          </select>
          <button
            disabled={busy || !adding.name.trim()}
            onClick={() =>
              run(async () => {
                const from = data.roles.find((r) => r.id === adding.copyFrom);
                const r = await api.createProjectRole(projectKey, { name: adding.name, permissions: from?.permissions ?? ['browse'] });
                setAdding({ name: '', copyFrom: '' });
                return r;
              }, tr(`Added ${adding.name.trim()}.`))
            }
          >
            Add role
          </button>
          <span className="spacer" />
          {dirty.length > 0 && (
            <>
              <button disabled={busy} onClick={() => setEdits({})}>
                Cancel
              </button>
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    let last = data;
                    for (const [id, permissions] of dirty) last = await api.updateProjectRole(projectKey, id, { permissions });
                    setEdits({});
                    return last;
                  }, tr(`Saved ${dirty.length} role${dirty.length === 1 ? '' : 's'}.`))
                }
              >
                Save permissions
              </button>
            </>
          )}
        </div>
      )}
      {note && <p className="meta ok">{note}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

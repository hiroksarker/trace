import { locale, tr } from './i18n';
import { useCallback, useEffect, useState } from 'react';
import type { AccessOverview, Api, Group, Member } from './api';
import { Icon } from './icons';

/** Settings > People > Groups: people a project can let in together, with one role. */
export function Groups({ api, people, onChange }: { api: Api; people: Member[]; onChange: () => void }) {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [name, setName] = useState('');
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.groups().then(setGroups, (e) => setError((e as Error).message));
  }, [api]);

  const run = async (fn: () => Promise<Group[]>) => {
    setBusy(true);
    setError('');
    try {
      setGroups(await fn());
      onChange();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="wcard">
      <header>
        <Icon name="list" />
        <h3>Groups</h3>
      </header>
      <p className="meta">Give a group a role in a project (Project settings, People) and everyone in it gets in. Take someone out and they lose it at once.</p>
      <form
        className="group-new"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => api.createGroup(name.trim()))) setName('');
        }}
      >
        <input placeholder="New group, such as Contractors" aria-label="New group name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <button disabled={busy || !name.trim()}>Add group</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {(groups ?? []).map((g) => {
        const outside = people.filter((p) => !p.removed && !g.members?.some((m) => m.id === p.id));
        return (
          <div key={g.id} className="group-row">
            <div className="group-head">
              <b>{g.name}</b>
              <span className="meta">
                {g.people} {g.people === 1 ? 'person' : 'people'}
              </span>
              <span className="spacer" />
              {g.canEdit ? (
                removing === g.id ? (
                  <>
                    <span className="meta">Everyone in it loses what it gives them.</span>
                    <button onClick={() => setRemoving('')}>Cancel</button>
                    <button className="danger" disabled={busy} onClick={() => run(() => api.removeGroup(g.id))}>
                      Remove group
                    </button>
                  </>
                ) : (
                  <button className="link danger" disabled={busy} onClick={() => setRemoving(g.id)}>
                    Remove
                  </button>
                )
              ) : (
                <span className="meta">Opens a project you don't administer, so you can't change it</span>
              )}
            </div>
            <div className="group-people">
              {g.members?.map((m) => (
                <span key={m.id} className="group-chip" title={m.email}>
                  {m.name || m.email}
                  {g.canEdit && (
                    <button aria-label={`Take ${m.name} out of ${g.name}`} disabled={busy} onClick={() => run(() => api.removeFromGroup(g.id, m.id))}>
                      ×
                    </button>
                  )}
                </span>
              ))}
              {g.canEdit && outside.length > 0 && (
                <select value="" disabled={busy} aria-label={`Add someone to ${g.name}`} onChange={(e) => run(() => api.addToGroup(g.id, e.target.value))}>
                  <option value="">Add someone…</option>
                  {outside.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name || p.email}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        );
      })}
      {groups && !groups.length && <p className="meta">No groups yet.</p>}
    </section>
  );
}

const VIA = { owner: '', person: tr('added by name'), group: tr('through a group'), everyone: tr('open project'), blocked: tr('blocked'), ended: tr('ended'), none: '' };

/** Settings > People > Who can open what: every person against the projects the viewer administers. */
export function WhoOpensWhat({ api, stamp }: { api: Api; stamp: number }) {
  const [data, setData] = useState<AccessOverview | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api.accessOverview().then(setData, (e) => setError((e as Error).message)), [api]);
  useEffect(() => {
    load();
  }, [load, stamp]);
  return (
    <section className="wcard">
      <header>
        <Icon name="list" />
        <h3>Who can open what</h3>
      </header>
      <p className="meta">The projects you administer. An empty box means no access.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {data && !data.projects.length && <p className="meta">You don't administer a project yet.</p>}
      {data && data.projects.length > 0 && (
        <div className="people-scroll">
          <table className="access-table access-matrix">
            <thead>
              <tr>
                <th>Name</th>
                {data.projects.map((p) => (
                  <th key={p.key} title={p.name}>
                    {p.key}
                    <span className="meta">{p.access === 'open' ? 'Open' : 'Private'}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.people.map((u) => (
                <tr key={u.id}>
                  <th scope="row">
                    {u.name}
                    <span className="meta">{tr(u.workspaceRole)}</span>
                  </th>
                  {data.projects.map((p) => {
                    const a = u.access[p.key];
                    if (!a || a.via === 'none') return <td key={p.key}><span className="sr-only">No access</span></td>;
                    return (
                      <td key={p.key} className={a.canOpen ? 'in' : 'out'}>
                        {a.canOpen ? tr(a.role.replace(/ \([^)]*\)/g, '')) : a.via === 'blocked' ? 'Blocked' : 'Ended'}
                        {a.canOpen && (
                          <span className="meta">
                            {VIA[a.via]}
                            {a.expiresAt && `, until ${new Date(a.expiresAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}`}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

import { useCallback, useEffect, useState } from 'react';
import type { Api, TestEnvironment } from '../api';
import { tr } from '../i18n';
import { Icon } from '../icons';
import { errorOf } from './shared';

type Row = { name: string; value: string; secret: boolean; /** A secret already saved, whose value isn't known here. */ kept: boolean };

/** Where the app under test runs, with the values tests use, so the same tests work on every environment. */
export function Environments({ api, projectKey, canManage, site, edit }: {
  api: Api; projectKey: string; canManage: boolean; /** Start with a new one for this address. */ site?: string; /** Start with this one open. */ edit?: string;
}) {
  const [list, setList] = useState<TestEnvironment[] | null>(null);
  const [editing, setEditing] = useState(canManage ? edit ?? (site ? 'new' : '') : '');
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(() => api.environments(projectKey).then(setList, (e) => setError(errorOf(e))), [api, projectKey]);
  useEffect(() => void load(), [load]);
  if (!list) return error ? <p className="error">{error}</p> : <p className="meta">Loading…</p>;
  const saved = () => (setEditing(''), void load());
  return (
    <div className="tm-page autotests">
      <div className="auto-bar">
        <p className="meta">Where your app runs, such as staging. Tests use its values as <code>{'{{name}}'}</code>, so one test works on every environment.</p>
        {canManage && list.length > 0 && <button className="primary" onClick={() => setEditing('new')}><Icon name="plus" /> Add environment</button>}
      </div>
      {error && <p className="error">{error}</p>}
      {editing === 'new' && <Form api={api} projectKey={projectKey} site={site} onSaved={saved} onCancel={() => setEditing('')} />}
      {!list.length && editing !== 'new' && (
        <div className="empty-state">
          <h3>No environments yet</h3>
          <p className="meta">Add the address of your app, and the test account it needs.</p>
          {canManage && <button className="primary" onClick={() => setEditing('new')}>Add environment</button>}
        </div>
      )}
      {list.map((e) =>
        editing === e.id ? (
          <Form key={e.id} api={api} projectKey={projectKey} old={e} onSaved={saved} onCancel={() => setEditing('')} />
        ) : (
          <section key={e.id} className="tile">
            <div className="auto-head">
              <div>
                <h3>{e.name}</h3>
                <span className="mono">{e.baseUrl}</span>
              </div>
              {canManage && (
                <span className="auto-actions">
                  <button onClick={() => setEditing(e.id)}><Icon name="edit" /> Edit</button>
                  <button className="danger-link" onClick={() => setRemoving(e.id)}>Delete</button>
                </span>
              )}
            </div>
            {removing === e.id && (
              <div className="tk-confirm" role="alertdialog" aria-label={tr(`Delete ${e.name}?`)}>
                <span>Delete this environment? Suites that use it need another one before they can run.</span>
                <button className="danger" onClick={() => api.deleteEnvironment(projectKey, e.id).then(() => (setRemoving(''), load()), (x) => setError(errorOf(x)))}>Delete</button>
                <button className="ghost" onClick={() => setRemoving('')}>Keep it</button>
              </div>
            )}
            {e.login && <p className="meta"><Icon name="key" /> {tr(`The browser signs in to this site as ${e.login.user}`)}</p>}
            {e.variables.length > 0 && (
              <dl className="auto-vars">
                {e.variables.map((v) => (
                  <div key={v.name}>
                    <dt className="mono">{v.name}</dt>
                    <dd>{v.secret ? <span className="meta"><Icon name="key" /> Secret</span> : v.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        ),
      )}
    </div>
  );
}

function Form({ api, projectKey, old, site, onSaved, onCancel }: { api: Api; projectKey: string; old?: TestEnvironment; site?: string; onSaved: () => void; onCancel: () => void }) {
  const [name, setName] = useState(old?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(old?.baseUrl ?? site ?? '');
  const [user, setUser] = useState(old?.login?.user ?? '');
  const [pass, setPass] = useState('');
  const [rows, setRows] = useState<Row[]>(() =>
    old ? old.variables.map((v) => ({ name: v.name, value: v.value ?? '', secret: v.secret, kept: v.secret })) : [
      { name: 'user', value: '', secret: false, kept: false }, { name: 'password', value: '', secret: true, kept: false },
    ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = (i: number, patch: Partial<Row>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  // A line nobody filled in isn't sent.
  const filled = rows.filter((r) => r.name.trim() && (r.value || r.kept || old));
  return (
    <form
      className="tile case-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          await api.saveEnvironment(projectKey, {
            name: name.trim(), baseUrl: baseUrl.trim(), login: user.trim() ? { user: user.trim(), ...(pass ? { password: pass } : {}) } : null,
            variables: filled.map((r) => ({ name: r.name.trim(), secret: r.secret, ...(r.secret && r.kept && !r.value ? {} : { value: r.value }) })),
          }, old?.id);
          onSaved();
        } catch (err) {
          setError(errorOf(err));
          setBusy(false);
        }
      }}
    >
      <h3>{old ? `Edit ${old.name}` : 'Add environment'}</h3>
      <div className="auto-fields">
        <label>Name<input value={name} required maxLength={60} autoFocus placeholder="Staging" onChange={(e) => setName(e.target.value)} /></label>
        <label>App address<input value={baseUrl} required type="url" placeholder="https://staging.example.com" onChange={(e) => setBaseUrl(e.target.value)} /></label>
      </div>
      <fieldset className="auto-var-edit">
        <legend>Login the browser asks for (optional)</legend>
        <p className="meta">Some sites, often staging, open a small window of the browser that wants a user and a password before you see any page. Write them here. A sign-in form on a page of your app is not this: use the values below for that.</p>
        <div className="auto-fields">
          <label>User<input value={user} maxLength={200} pattern="[^:]*" title={tr('Without a colon')} autoComplete="off" onChange={(e) => setUser(e.target.value)} /></label>
          <label>Password<input
            type="password" value={pass} maxLength={1000} required={!!user.trim() && !old?.login} autoComplete="new-password"
            placeholder={old?.login ? tr('Saved. Type to replace it') : ''} onChange={(e) => setPass(e.target.value)}
          /></label>
        </div>
      </fieldset>
      <fieldset className="auto-var-edit">
        <legend>Values for tests</legend>
        {rows.map((r, i) => (
          <div key={i}>
            <input aria-label="Name" value={r.name} maxLength={40} placeholder="user" onChange={(e) => change(i, { name: e.target.value, kept: false })} className="mono" />
            <input
              aria-label="Value" value={r.value} maxLength={4000} type={r.secret ? 'password' : 'text'} autoComplete="new-password"
              placeholder={r.kept ? tr('Saved. Type to replace it') : ''} onChange={(e) => change(i, { value: e.target.value })}
            />
            <label className="check-line"><input type="checkbox" checked={r.secret} onChange={(e) => change(i, { secret: e.target.checked, kept: false })} /> Secret</label>
            <button type="button" className="icon-btn" aria-label="Remove" title="Remove" onClick={() => setRows(rows.filter((_, n) => n !== i))}><Icon name="trash" /></button>
          </div>
        ))}
        <button type="button" className="link" onClick={() => setRows([...rows, { name: '', value: '', secret: false, kept: false }])}>Add a value</button>
        <p className="meta">Secrets are kept encrypted, never shown again and covered in screenshots of the field they are typed into. Anyone who can run tests can use them in a test, so use accounts made for testing.</p>
      </fieldset>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={busy || !name.trim() || !baseUrl.trim()}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}

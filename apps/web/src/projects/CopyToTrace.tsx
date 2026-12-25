import { useEffect, useState } from 'react';
import type { Api, CopyTo } from '../api';
import { locale, tr } from '../i18n';

const EMPTY = { url: '', email: '', password: '', code: '', token: '', key: '', workspace: '', session: '' };

/** Copies the project to another Trace, such as the team's online one, and later brings that copy up to date. */
export function CopyToTrace({ api, projectKey }: { api: Api; projectKey: string }) {
  const [state, setState] = useState<CopyTo | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [choose, setChoose] = useState<{ id: string; name: string }[]>([]);
  const [withToken, setWithToken] = useState(false);
  const [askCode, setAskCode] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setState(null);
    setEditing(false);
    api.copyTo(projectKey).then(setState, (e) => setError(e.message));
  }, [api, projectKey]);
  const t = state?.target;
  const running = t?.status === 'running';
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => api.copyTo(projectKey).then(setState, () => undefined), 1500);
    return () => clearInterval(timer);
  }, [api, projectKey, running]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  /** Starts the sign-in over: another address or person has other workspaces. */
  const again = (next: typeof EMPTY) => {
    setForm({ ...next, code: '', workspace: '', session: '' });
    setChoose([]);
    setAskCode(false);
  };
  const connect = () =>
    act(async () => {
      const answer = await api.connectCopy(projectKey, {
        url: form.url,
        ...(withToken ? { token: form.token } : form.session ? { session: form.session } : { email: form.email, password: form.password }),
        ...(form.code.trim() ? { code: form.code.trim() } : {}),
        ...(form.key.trim() ? { key: form.key.trim() } : {}),
        ...(form.workspace ? { workspace: form.workspace } : {}),
      });
      if ('needsCode' in answer) {
        if (askCode) setError(answer.message);
        setAskCode(true);
        return;
      }
      if ('choose' in answer) {
        setChoose(answer.choose);
        setForm({ ...form, workspace: answer.choose[0].id, session: answer.session ?? '' });
        return;
      }
      setState(answer);
      setEditing(false);
      again(EMPTY);
    });

  if (!state) return error ? <p className="error">{error}</p> : null;
  const pct = t?.status === 'done' ? 100 : t?.total ? Math.min(99, Math.round((t.sent / t.total) * 100)) : 0;
  const n = (v: number) => v.toLocaleString(locale);
  return (
    <section className="tile wide jira-direct">
      <h3>Copy to another Trace</h3>
      <p className="meta">
        Work on {projectKey} here, on your own, and put it on your team's Trace when it is ready: tickets, tests, runs, pages, files,
        the plan and their history. Copy again at any time to bring that one up to date. It goes one way, so nothing comes back here.
      </p>
      {!state.serverReady && <p className="meta">The server needs TRACE_SECRET_KEY set first.</p>}
      {t && !editing && (
        <div className="connected">
          <span className="ok-dot" /> Connected to <b>{t.workspace}</b> on <span className="mono">{new URL(t.url).host}</span> as {t.account}
          <span className="spacer" />
          <button className="link" disabled={running} onClick={() => (again({ ...EMPTY, url: t.url, email: t.account, key: t.key }), setEditing(true))}>
            Change
          </button>
          <button className="link danger" disabled={running} onClick={() => act(async () => setState(await api.disconnectCopy(projectKey)))}>
            Disconnect
          </button>
        </div>
      )}
      {state.serverReady && (!t || editing) && (
        <form className="jira-form" onSubmit={(e) => (e.preventDefault(), connect())}>
          <label>
            Address of the other Trace
            <input placeholder="https://trace.your-team.com" value={form.url} onChange={(e) => again({ ...form, url: e.target.value })} required />
          </label>
          {withToken ? (
            <label>
              Token from there
              <input type="password" autoComplete="off" value={form.token} onChange={(e) => again({ ...form, token: e.target.value })} required />
            </label>
          ) : (
            <>
              <label>
                Your email there
                <input type="email" autoComplete="off" value={form.email} onChange={(e) => again({ ...form, email: e.target.value })} required />
              </label>
              <label>
                Your password there
                <input type="password" autoComplete="off" value={form.password} onChange={(e) => again({ ...form, password: e.target.value })} required />
              </label>
            </>
          )}
          {askCode && !form.session && (
            <label>
              Code from your authenticator app
              <input autoComplete="one-time-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required autoFocus />
            </label>
          )}
          <label>
            Project key there
            <input placeholder={projectKey} value={form.key} maxLength={10} onChange={(e) => setForm({ ...form, key: e.target.value.toUpperCase() })} />
          </label>
          {choose.length > 0 && (
            <label>
              Workspace
              <select value={form.workspace} onChange={(e) => setForm({ ...form, workspace: e.target.value })}>
                {choose.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </label>
          )}
          <button className="primary" disabled={busy}>{busy ? 'Checking…' : 'Connect'}</button>
          {editing && <button type="button" onClick={() => setEditing(false)}>Cancel</button>}
          <p className="meta grow">
            You need to be an admin there. Your password is used once and not kept: Trace makes itself a token for that workspace, and
            ends it when you disconnect.{' '}
            <button type="button" className="link" onClick={() => (setWithToken(!withToken), again(form))}>
              {withToken ? 'Use my password' : 'I sign in with Google, Microsoft or SAML'}
            </button>
          </p>
          {withToken && <p className="meta grow">Make a personal token there, as the guide for scripts and agents says, and paste it here.</p>}
        </form>
      )}
      {t && !editing && (
        <div className="sync-box">
          <div className="jql-row">
            <span className="grow">
              {t.finishedAt && !running ? (
                <>Last copy: {new Date(t.finishedAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</>
              ) : running ? (
                <>Copying to {t.key}…</>
              ) : (
                <>Ready to copy to {t.key}. The copy starts private there: you decide who can open it.</>
              )}
            </span>
            {running ? (
              <button disabled={busy} onClick={() => act(async () => setState(await api.stopCopy(projectKey)))}>Stop</button>
            ) : (
              <button className="primary" disabled={busy} onClick={() => act(async () => setState(await api.startCopy(projectKey)))}>
                {t.status === 'ready' ? 'Copy now' : 'Copy again'}
              </button>
            )}
          </div>
          {t.status !== 'ready' && (
            <div className={`sync-state ${t.status}`}>
              <div className="sync-line">
                <strong>{{ running: tr('Copying…'), done: tr('Done'), failed: tr('Stopped by an error'), stopped: tr('Stopped') }[t.status]}</strong>
                {running && <span>{n(t.sent)} of {n(t.total)}</span>}
                {t.report && (
                  <span>
                    {n(t.report.created)} new · {n(t.report.updated)} updated · {n(t.report.removed)} removed · {n(t.report.files)} files
                  </span>
                )}
                {t.status === 'done' && (
                  <a href={t.url} target="_blank" rel="noreferrer">Open the other Trace</a>
                )}
              </div>
              <div className="bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <span style={{ width: `${pct}%` }} />
              </div>
              {t.error && <p className="error">{t.error}</p>}
              {t.report && <Notes report={t.report} />}
            </div>
          )}
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <p className="meta">
        Someone may edit the copy too. A field they changed stays as they left it, and you see which ones here. People are matched by
        email. Repository, Jira and chat connections are not copied.
      </p>
    </section>
  );
}

function Notes({ report }: { report: NonNullable<NonNullable<CopyTo['target']>['report']> }) {
  const lists = [
    [tr('Changed on the other Trace, so left as they are there'), report.kept],
    [tr('Got another number, because theirs was taken'), report.renumbered],
    [tr('Good to know'), report.warnings],
  ] as const;
  return (
    <>
      {lists.filter(([, list]) => list.length > 0).map(([title, list]) => (
        <div key={title} className="copy-notes">
          <b>{title}</b>
          <ul>
            {list.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
      ))}
      {report.more > 0 && <p className="meta">and {report.more} more</p>}
    </>
  );
}

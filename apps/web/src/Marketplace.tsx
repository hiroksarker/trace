import { locale, mark, tr } from './i18n';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AiSettings, Api, AppDelivery, AppEventType, AppInstall, MarketApp } from './api';
import { Icon } from './icons';
import type { View } from './engine/pages';

const CATEGORIES = [mark('All'), mark('Chat'), mark('Automation'), mark('Testing'), mark('Source code'), mark('Import'), mark('AI and agents')];

/** A plain tile with the app's initials; no third-party logos are shipped. */
const TINT: Record<string, string> = {
  slack: '#611f69', teams: '#4b53bc', discord: '#5865f2', 'google-chat': '#188038', mattermost: '#1e325c',
  webhook: '#334155', github: '#24292f', jira: '#0c66e4', testrail: '#5b8c2a', 'ci-results': '#b45309',
  'browser-runner': '#c2410c', 'mcp-agents': '#7c3aed', claude: '#c15f3c',
};
function Logo({ app, big }: { app: Pick<MarketApp, 'id' | 'name'>; big?: boolean }) {
  const letters = app.name.split(/[\s-]+/).filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <span className={big ? 'app-logo big' : 'app-logo'} style={{ background: TINT[app.id] ?? '#0b6e99' }} aria-hidden>
      {letters}
    </span>
  );
}

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return tr('just now');
  if (s < 3600) return tr(`${Math.floor(s / 60)} min ago`);
  if (s < 86400) return tr(`${Math.floor(s / 3600)} h ago`);
  return new Date(iso).toLocaleDateString(locale);
};

const until = (iso: string) => {
  const s = (new Date(iso).getTime() - Date.now()) / 1000;
  if (s < 60) return tr('in under a minute');
  if (s < 3600) return tr(`in ${Math.ceil(s / 60)} min`);
  return tr(`in ${Math.ceil(s / 3600)} h`);
};

function Status({ app }: { app: MarketApp }) {
  if (app.kind === 'webhook') {
    return app.installs ? (
      <span className="app-status on"><Icon name="check" /> {app.installs === 1 ? 'Installed' : `Installed ${app.installs} times`}</span>
    ) : (
      <span className="app-status">Not installed</span>
    );
  }
  return (
    <span className={app.status?.on ? 'app-status on' : 'app-status'}>
      {app.status?.on && <Icon name="check" />} Built in · {app.status?.label ?? 'Ready'}
    </span>
  );
}

export function Marketplace({ api, admin, onView }: { api: Api; admin: boolean; onView: (v: View) => void }) {
  const [apps, setApps] = useState<MarketApp[]>([]);
  const [events, setEvents] = useState<AppEventType[]>([]);
  const [ready, setReady] = useState(true);
  const [category, setCategory] = useState('All');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.apps().then((r) => {
      setApps(r.apps);
      setEvents(r.events);
      setReady(r.serverReady);
    }, (e) => setError((e as Error).message));
  }, [api]);
  useEffect(load, [load]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return apps.filter((a) =>
      (category === 'All' || (category === 'Installed' ? a.installs > 0 || a.status?.on : a.category === category)) &&
      (!q || `${a.name} ${a.summary} ${a.category}`.toLowerCase().includes(q)),
    );
  }, [apps, category, query]);
  const current = apps.find((a) => a.id === open) ?? null;
  const installed = apps.filter((a) => a.installs > 0 || a.status?.on).length;

  return (
    <div className="board-page market">
      <div className="board-head">
        <span className="board-icon apps"><Icon name="apps" /></span>
        <div>
          <h2>Apps</h2>
          <p className="meta">
            Connect Trace to the tools your team already uses. Every app is free and open source; add your own with one JSON file in{' '}
            <code>marketplace/</code>.
          </p>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {!ready && <p className="callout">Apps that send messages need TRACE_SECRET_KEY on the server, to keep their addresses encrypted.</p>}

      <div className="market-bar">
        <div className="chips" role="tablist">
          {[...CATEGORIES, mark('Installed')].map((c) => (
            <button key={c} role="tab" aria-selected={category === c} className={category === c ? 'chip on' : 'chip'} onClick={() => setCategory(c)}>
              {tr(c)}
              {c === 'Installed' && installed > 0 && <span className="chip-n">{installed}</span>}
            </button>
          ))}
        </div>
        <label className="market-search">
          <Icon name="search" />
          <input placeholder="Search apps" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search apps" />
        </label>
      </div>

      <div className="app-grid">
        {shown.map((a) => (
          <button key={a.id} className="app-card" onClick={() => setOpen(a.id)}>
            <div className="app-card-head">
              <Logo app={a} />
              <div>
                <b>{a.name}</b>
                <span className="meta">{tr(a.category)} · by {a.publisher}</span>
              </div>
            </div>
            <p>{a.summary}</p>
            <Status app={a} />
          </button>
        ))}
        {!shown.length && <p className="meta">No apps match. Try another category, or add one to marketplace/ in the repository.</p>}
      </div>

      {current && (
        <AppDetail
          api={api}
          app={current}
          events={events}
          admin={admin}
          ready={ready}
          onClose={() => setOpen(null)}
          onChanged={load}
          onView={(v) => (setOpen(null), onView(v))}
        />
      )}
    </div>
  );
}

function AppDetail(props: {
  api: Api; app: MarketApp; events: AppEventType[]; admin: boolean; ready: boolean;
  onClose: () => void; onChanged: () => void; onView: (v: View) => void;
}) {
  const { api, app, admin, onClose } = props;
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  return (
    <div className="drawer-back" onClick={onClose}>
      <aside className="app-drawer" role="dialog" aria-label={app.name} onClick={(e) => e.stopPropagation()}>
        <header>
          <Logo app={app} big />
          <div>
            <h2>{app.name}</h2>
            <span className="meta">{tr(app.category)} · by {app.publisher}</span>
          </div>
          <button className="ghost icon" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </header>
        <Status app={app} />
        <p>{app.description}</p>
        {app.setup.length > 0 && (
          <>
            <h4>Set it up</h4>
            <ol className="app-steps">{app.setup.map((s) => <li key={s}>{s}</li>)}</ol>
          </>
        )}
        {app.docs && (
          <p><a href={app.docs} target="_blank" rel="noreferrer">Documentation <Icon name="arrow" /></a></p>
        )}
        {app.kind === 'builtin' ? (
          <BuiltinActions api={api} app={app} admin={admin} onView={props.onView} onChanged={props.onChanged} />
        ) : admin ? (
          <Installs {...props} />
        ) : (
          <p className="callout">Ask a workspace admin to install {app.name}.</p>
        )}
      </aside>
    </div>
  );
}

function BuiltinActions({ api, app, admin, onView, onChanged }: { api: Api; app: MarketApp; admin: boolean; onView: (v: View) => void; onChanged: () => void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (app.opens === 'ai-key') {
    if (!admin) return <p className="callout">Ask a workspace admin to add the key.</p>;
    return (
      <>
      <form
        className="app-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            await api.setAiKey(key.trim());
            setKey('');
            onChanged();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          {app.status?.on ? 'Replace the Anthropic API key' : 'Anthropic API key'}
          <input type="password" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="app-actions"><button className="primary" disabled={busy || key.trim().length < 20}>Save key</button></div>
      </form>
      {app.status?.on && <AiModel api={api} />}
      {app.status?.on && <AiLimit api={api} />}
      </>
    );
  }
  if (app.opens === 'project-settings') {
    return admin ? (
      <div className="app-actions"><button className="primary" onClick={() => onView('integrations')}>Open project settings</button></div>
    ) : (
      <p className="callout">Ask a workspace admin to connect {app.name}.</p>
    );
  }
  if (app.opens === 'test-runs') {
    return <div className="app-actions"><button className="primary" onClick={() => onView('runs')}>Go to test runs</button></div>;
  }
  return null;
}

/** Which model writes: a Claude model from a list, or any name when the server has a model server of its own. */
function AiModel({ api }: { api: Api }) {
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const show = (s: AiSettings) => (setSettings(s), setModel(s.model));
  useEffect(() => void api.aiSettings().then(show, (e) => setError(e.message)), [api]);
  if (!settings) return error ? <p className="error">{error}</p> : null;
  return (
    <form
      className="app-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          show(await api.setAiModel(model.trim()));
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Model
        {settings.ownServer ? (
          <input required maxLength={100} spellCheck={false} placeholder="qwen3:8b" value={model} onChange={(e) => setModel(e.target.value)} />
        ) : (
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            {[...new Set([settings.model, ...settings.models])].map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        )}
      </label>
      <p className="meta">
        {settings.ownServer
          ? 'This Trace uses its own model server. Type the name the model has there.'
          : 'Opus writes best. Sonnet and Haiku cost less.'}
      </p>
      {error && <p className="error">{error}</p>}
      <div className="app-actions"><button disabled={busy || !model.trim() || model.trim() === settings.model}>Save model</button></div>
    </form>
  );
}

/** The most tokens the workspace may use in a month, and how much of it is gone. */
function AiLimit({ api }: { api: Api }) {
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [limit, setLimit] = useState('');
  const [daily, setDaily] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const show = (s: AiSettings) => (
    setSettings(s),
    setLimit(s.monthlyTokenLimit ? String(s.monthlyTokenLimit) : ''),
    setDaily(s.dailyTokenLimitPerActor ? String(s.dailyTokenLimitPerActor) : '')
  );
  useEffect(() => void api.aiSettings().then(show, (e) => setError(e.message)), [api]);
  if (!settings) return error ? <p className="error">{error}</p> : null;
  const used = settings.tokensThisMonth ?? 0;
  const max = settings.monthlyTokenLimit ?? null;
  const dailyMax = settings.dailyTokenLimitPerActor ?? null;
  const next = limit.trim() ? Number(limit) : null;
  const nextDaily = daily.trim() ? Number(daily) : null;
  return (
    <form
      className="app-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          show(await api.setAiLimit(next, nextDaily));
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Monthly token limit
        <input type="number" min={1000} step={1} placeholder="No limit" value={limit} onChange={(e) => setLimit(e.target.value)} />
      </label>
      <p className="meta">
        {used.toLocaleString(locale)} tokens used this month{max ? ` of ${max.toLocaleString(locale)}` : ''}. At the limit, AI help stops until the next
        month (UTC) or until an admin raises it; the rest of Trace carries on.
      </p>
      {max !== null && <progress className="ai-limit" value={Math.min(used, max)} max={max} aria-label="Tokens used this month" />}
      <label>
        Daily limit per person
        <input type="number" min={1000} step={1} placeholder="No limit" value={daily} onChange={(e) => setDaily(e.target.value)} />
      </label>
      <p className="meta">
        The most tokens one person or agent token may use in a day (UTC). It stops a single runaway or misused caller from draining the
        month's budget on its own.
      </p>
      {error && <p className="error">{error}</p>}
      <div className="app-actions"><button disabled={busy || (next === max && nextDaily === dailyMax)}>Save limit</button></div>
    </form>
  );
}

function Installs({ api, app, events, ready, onChanged }: { api: Api; app: MarketApp; events: AppEventType[]; ready: boolean; onChanged: () => void }) {
  const [installs, setInstalls] = useState<AppInstall[]>([]);
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [log, setLog] = useState<string | null>(null);
  const load = useCallback(() => {
    api.appInstalls(app.id).then((list) => {
      setInstalls(list);
      setAdding(list.length === 0);
    }, () => {});
  }, [api, app.id]);
  useEffect(load, [load]);
  const changed = () => (load(), onChanged());

  return (
    <>
      {secret && (
        <div className="callout secret">
          <b>Signing secret</b> (shown once; keep it with the receiver):
          <code>{secret}</code>
          <span className="meta">Check that x-trace-signature equals sha256= plus the HMAC-SHA256 of the raw body with this secret.</span>
        </div>
      )}
      {installs.length > 0 && <h4>Installed</h4>}
      {installs.map((i) => (
        <InstallRow key={i.id} api={api} install={i} events={events} open={log === i.id} onLog={() => setLog(log === i.id ? null : i.id)} onChanged={changed} />
      ))}
      {adding ? (
        <InstallForm
          api={api}
          app={app}
          events={events}
          ready={ready}
          first={installs.length === 0}
          onCancel={installs.length ? () => setAdding(false) : undefined}
          onDone={(i) => {
            if (i.signingSecret) setSecret(i.signingSecret);
            setAdding(false);
            setLog(i.id);
            changed();
          }}
        />
      ) : (
        <div className="app-actions"><button onClick={() => setAdding(true)}><Icon name="plus" /> Add another</button></div>
      )}
    </>
  );
}

function EventPicker({ events, value, onChange }: { events: AppEventType[]; value: string[]; onChange: (v: string[]) => void }) {
  const groups = [...new Set(events.map((e) => e.group))];
  return (
    <div className="event-picker">
      {groups.map((g) => (
        <fieldset key={g}>
          <legend>{g}</legend>
          {events.filter((e) => e.group === g).map((e) => (
            <label key={e.type} className="check">
              <input
                type="checkbox"
                checked={value.includes(e.type)}
                onChange={(x) => onChange(x.target.checked ? [...value, e.type] : value.filter((v) => v !== e.type))}
              />
              {e.label}
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  );
}

export function ProjectPicker({ api, value, onChange }: { api: Api; value: string[]; onChange: (v: string[]) => void }) {
  const [projects, setProjects] = useState<{ key: string; name: string }[]>([]);
  useEffect(() => void api.projects().then(setProjects, () => {}), [api]);
  return (
    <div className="project-picker">
      <label className="check">
        <input type="checkbox" checked={value.length === 0} onChange={() => onChange([])} /> Every project
      </label>
      {projects.map((p) => (
        <label key={p.key} className="check">
          <input
            type="checkbox"
            checked={value.includes(p.key)}
            onChange={(x) => onChange(x.target.checked ? [...value, p.key] : value.filter((v) => v !== p.key))}
          />
          <code>{p.key}</code> {p.name}
        </label>
      ))}
    </div>
  );
}

function InstallForm({ api, app, events, ready, first, onCancel, onDone }: {
  api: Api; app: MarketApp; events: AppEventType[]; ready: boolean; first: boolean;
  onCancel?: () => void; onDone: (i: AppInstall) => void;
}) {
  const [name, setName] = useState(first ? app.name : '');
  const [url, setUrl] = useState('');
  const [picked, setPicked] = useState<string[]>(app.defaultEvents);
  const [projects, setProjects] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="app-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          const made = await api.installApp({ appId: app.id, name: name.trim() || undefined, url: url.trim(), events: picked, projects });
          // Send a test message straight away, so the admin sees it arrive.
          await api.testInstall(made.id).catch(() => undefined);
          onDone(made);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h4>{first ? `Install ${app.name}` : `Add another ${app.name}`}</h4>
      <label>
        Name
        <input value={name} placeholder={`${app.name}: #qa`} onChange={(e) => setName(e.target.value)} maxLength={80} />
      </label>
      <label>
        {app.url?.label ?? 'Address'}
        <input value={url} placeholder={app.url?.placeholder} onChange={(e) => setUrl(e.target.value)} autoComplete="off" spellCheck={false} />
        {app.url?.hosts.length ? <span className="meta">Must be on {app.url.hosts.join(' or ')}. Kept encrypted.</span> : <span className="meta">Any public https address. Kept encrypted.</span>}
      </label>
      <h5>Send these events</h5>
      <EventPicker events={events} value={picked} onChange={setPicked} />
      <h5>From</h5>
      <ProjectPicker api={api} value={projects} onChange={setProjects} />
      {error && <p className="error">{error}</p>}
      <div className="app-actions">
        <button className="primary" disabled={busy || !ready || !url.trim() || !picked.length}>
          {busy ? 'Installing…' : 'Install and send a test'}
        </button>
        {onCancel && <button type="button" className="ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

function InstallRow({ api, install, events, open, onLog, onChanged }: {
  api: Api; install: AppInstall; events: AppEventType[]; open: boolean; onLog: () => void; onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState(install.events);
  const [projects, setProjects] = useState(install.projects);
  const [deliveries, setDeliveries] = useState<AppDelivery[] | null>(null);
  const loadLog = useCallback(() => void api.appDeliveries(install.id).then(setDeliveries, () => {}), [api, install.id]);
  useEffect(() => {
    if (!open) return;
    loadLog();
    const t = setInterval(loadLog, 4000);
    return () => clearInterval(t);
  }, [open, loadLog]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setNote('');
    try {
      await fn();
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const last = install.lastDelivery;
  const label = (t: string) => events.find((e) => e.type === t)?.label ?? t;

  return (
    <div className={install.enabled ? 'install' : 'install off'}>
      <div className="install-head">
        <div>
          <b>{install.name}</b>
          <span className="meta">
            {install.urlHint}
            {install.signed && ' · signed'} · {install.events.length} {install.events.length === 1 ? 'event' : 'events'} · {install.projects.length ? install.projects.join(', ') : 'every project'}
          </span>
        </div>
        <label className="app-switch" title={install.enabled ? 'Turn off' : 'Turn on'}>
          <input type="checkbox" className="switch-input" checked={install.enabled} disabled={busy}
            onChange={(e) => act(() => api.updateInstall(install.id, { enabled: e.target.checked }).then(onChanged))} />
          <span>{install.enabled ? 'On' : 'Off'}</span>
        </label>
      </div>
      <div className="install-state">
        {last ? (
          <span className={`ddot ${last.status}`}>
            Last delivery {last.status}{last.code ? ` (${last.code})` : ''} {ago(last.at)}
          </span>
        ) : (
          <span className="ddot">No events sent yet</span>
        )}
        {install.failing > 0 && <span className="ddot failed">{install.failing} failed today</span>}
      </div>
      <div className="app-actions">
        <button disabled={busy} onClick={() => act(async () => {
          const r = await api.testInstall(install.id);
          setNote(tr(r.status === 'delivered' ? `Test message delivered in ${r.ms} ms.` : `!Test failed: ${r.error}`));
          onChanged();
          if (open) loadLog();
        })}>Send a test</button>
        <button className={open ? 'on' : ''} onClick={onLog}>Delivery log</button>
        <button onClick={() => setEditing(!editing)}>Events and projects</button>
        <button className="ghost danger" disabled={busy} onClick={() => act(() => api.removeInstall(install.id).then(onChanged))}>Remove</button>
      </div>
      {note && <p className={note.startsWith('!') ? 'error' : 'ok-note'}>{note.replace(/^!/, '')}</p>}
      {editing && (
        <div className="app-form inline">
          <EventPicker events={events} value={picked} onChange={setPicked} />
          <ProjectPicker api={api} value={projects} onChange={setProjects} />
          <div className="app-actions">
            <button className="primary" disabled={busy || !picked.length}
              onClick={() => act(() => api.updateInstall(install.id, { events: picked, projects }).then(() => (setEditing(false), onChanged())))}>
              Save
            </button>
          </div>
        </div>
      )}
      {open && (
        <table className="deliveries">
          <thead>
            <tr><th>When</th><th>Event</th><th>Status</th><th>Response</th><th /></tr>
          </thead>
          <tbody>
            {deliveries?.length === 0 && <tr><td colSpan={5} className="meta">Nothing sent yet. Deliveries show here as events happen.</td></tr>}
            {deliveries?.map((d) => (
              <tr key={d.id}>
                <td className="meta">{ago(d.createdAt)}</td>
                <td>
                  {d.event === 'ping' ? 'Test message' : label(d.event)}
                  {d.ref && <code> {d.ref}</code>}
                </td>
                <td>
                  <span className={`pill ${d.status === 'delivered' ? 'passed' : d.status === 'failed' ? 'failed' : 'blocked'}`}>{d.status}</span>
                  {d.attempts > 1 && <span className="meta"> {d.attempts} tries</span>}
                  {d.nextAt && d.attempts > 0 && <span className="meta"> · next try {until(d.nextAt)}</span>}
                </td>
                <td className="meta">
                  {d.code ? `${d.code}` : ''}
                  {d.ms !== null && ` · ${d.ms} ms`}
                  {d.error && <div className="error small">{d.error}</div>}
                </td>
                <td>
                  {d.status === 'failed' && (
                    <button className="link" disabled={busy} onClick={() => act(() => api.retryDelivery(d.id).then(loadLog))}>Retry</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

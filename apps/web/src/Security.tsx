import { locale, tr } from './i18n';
import { useEffect, useState } from 'react';
import { ssoProviders, type Api, type AuditEvent, type Me } from './api';
import { Icon } from './icons';

/** Action groups for the filter, with the words a person would look for. */
const GROUPS: { id: string; label: string }[] = [
  { id: '', label: tr('All activity') },
  { id: 'auth', label: tr('Sign-ins') },
  { id: 'member', label: tr('Members and roles') },
  { id: 'token', label: tr('Tokens') },
  { id: 'workspace', label: tr('Workspace settings') },
  { id: 'ai', label: 'AI key' },
  { id: 'github', label: tr('GitHub') },
  { id: 'app', label: tr('Apps') },
  { id: 'automation', label: tr('Automation') },
  { id: 'feature', label: tr('Features') },
  { id: 'licence', label: tr('Licence') },
  { id: 'import', label: tr('Imports') },
  { id: 'project', label: tr('Projects') },
  { id: 'audit', label: tr('Exports of this log') },
];

/** Plain words for each action, so the log reads without a legend. */
function describe(e: AuditEvent): string {
  const d = e.details as Record<string, any>;
  const via = (m?: string) => (tr(m === 'google' ? 'Google' : m === 'microsoft' ? 'Microsoft' : m === 'saml' ? 'single sign-on (SAML)' : 'password'));
  switch (e.action) {
    case 'auth.signup': return tr(`Created an account (${via(d.method)})`);
    case 'auth.login': return tr('Signed in with a password');
    case 'auth.sso_login': return tr(`Signed in with ${via(d.provider)}`);
    case 'auth.sso_linked': return tr(`Linked a ${e.target} account`);
    case 'auth.login_failed': return tr('Failed to sign in (wrong password)');
    case 'auth.logout': return tr('Signed out');
    case 'auth.invite_accepted': return tr('Accepted an invite and set a password');
    case 'auth.mfa_on': return tr('Turned on two-step sign-in');
    case 'auth.mfa_off': return tr('Turned off two-step sign-in');
    case 'auth.mfa_failed': return tr('Failed to sign in (wrong two-step code)');
    case 'auth.mfa_recovery_used': return tr('Used a recovery code');
    case 'auth.mfa_codes_renewed': return tr('Made new recovery codes');
    case 'member.mfa_reset': return tr(`Turned off two-step sign-in for ${e.target}`);
    case 'workspace.mfa_required_changed': return tr(d.required ? 'Required two-step sign-in' : 'Stopped requiring two-step sign-in');
    case 'auth.password_changed': return tr('Changed their password');
    case 'auth.password_change_failed': return tr('Failed to change their password (wrong current password)');
    case 'auth.password_link': return tr(e.target ? `Made a password link for ${e.target}` : 'Asked for a password link by email');
    case 'auth.password_reset': return tr('Set a new password with a link');
    case 'member.invited_again': return tr(`Made a new invite link for ${e.target}`);
    case 'member.removed': return tr(`Removed ${e.target}`);
    case 'token.created': return tr(`Made a ${d.kind} token “${e.target}”`);
    case 'token.revoked': return tr(`Revoked the ${d.kind} token “${e.target}”`);
    case 'workspace.created': return tr(`Created the workspace “${e.target}”`);
    case 'workspace.sso_required_changed':
      return tr(d.required ? 'Required single sign-on' : 'Allowed password sign-in again');
    case 'member.added': return tr(`Added ${e.target} as ${d.role}${d.invited ? ' (invited)' : ''}`);
    case 'member.role_changed': return tr(`Changed ${e.target} from ${d.from} to ${d.to}`);
    case 'tunnel.opened': return tr(e.target === 'share' ? 'Opened Trace to other computers' : 'Opened the tunnel for GitHub');
    case 'tunnel.closed': return tr(e.target === 'share' ? 'Closed Trace to other computers' : 'Closed the tunnel for GitHub');
    case 'project.copied': return tr(`Copied project ${e.target} here from another Trace`);
    case 'project_copy.connected': return tr(`Connected ${e.target} to another Trace, ${d.url}`);
    case 'project_copy.disconnected': return tr(`Disconnected ${e.target} from the other Trace`);
    case 'project_copy.started': return tr(`Copied ${e.target} to ${d.url}`);
    case 'project.created': return tr(`Created project ${e.target}`);
    case 'ai.key_set': return tr(d.keyChanged ? `Set the AI key (${d.keyHint})` : 'Changed the AI model');
    case 'ai.key_removed': return tr('Removed the AI key');
    case 'github.secret_rotated': return tr('Made a new GitHub webhook secret');
    case 'github.disconnected': return tr('Disconnected GitHub');
    case 'github.repo_connected': return tr(`Connected ${e.target} to a project`);
    case 'github.repo_disconnected': return tr(`Disconnected ${e.target}`);
    case 'jira.connected': return tr(`Connected Jira at ${e.target} (${d.tokenHint})`);
    case 'jira.disconnected': return tr('Disconnected Jira');
    case 'testrail.connected': return tr(`Connected TestRail at ${e.target} (${d.keyHint})`);
    case 'testrail.disconnected': return tr('Disconnected TestRail');
    case 'import.sync_started': return tr(`Started copying Jira issues into ${e.target}: ${d.jql}`);
    case 'import.jira': return tr(`Imported ${d.created} items from Jira into ${e.target}`);
    case 'import.testrail': return tr(`Imported ${d.created} cases from TestRail into ${e.target}`);
    case 'feature.changed': return tr(`Turned ${d.on ? 'on' : 'off'} the feature “${e.target}”`);
    case 'licence.added': return tr(`Added a licence for ${e.target}, until ${String(d.until).slice(0, 10)}`);
    case 'app.installed': return tr(`Installed ${e.target}, sending to ${d.host}`);
    case 'app.changed': return tr(`Changed ${e.target} (${(d.fields ?? []).join(', ')})`);
    case 'app.removed': return tr(`Removed ${e.target}`);
    case 'automation.created': return tr(`Created the rule ${e.target} (${d.trigger})`);
    case 'automation.changed': return tr(`Changed the rule ${e.target} (${(d.changed ?? []).join(', ')})`);
    case 'automation.removed': return tr(`Deleted the rule ${e.target}`);
    case 'audit.exported': return tr(`Exported ${d.rows} audit events`);
    default: return e.action;
  }
}

const tone = (action: string) =>
  action === 'auth.login_failed' || action === 'auth.mfa_failed' ? 'critical' : action.startsWith('auth.') ? 'auth' : action.startsWith('member.') || action.startsWith('workspace.') ? 'admin' : 'other';

function browser(ua: string | null): string {
  if (!ua) return '';
  if (/curl|Go-http|node|python/i.test(ua)) return ua.split(' ')[0];
  const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Mac OS/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return tr(os ? `${b} on ${os}` : b);
}

/** Workspace security: the SSO requirement and the audit log. Admins and owners. */
export function Security({ api, me, workspaceId }: { api: Api; me: Me; workspaceId: string }) {
  const ws = me.workspaces.find((w) => w.id === workspaceId);
  const [required, setRequired] = useState(ws?.sso_required ?? false);
  const [twoStep, setTwoStep] = useState(ws?.mfa_required ?? false);
  const [without, setWithout] = useState<string[]>([]);
  const [providers, setProviders] = useState<{ id: string; name: string }[]>([]);
  const [group, setGroup] = useState('');
  const [actor, setActor] = useState('');
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [share, setShare] = useState<Awaited<ReturnType<Api['share']>> | null>(null);
  const [sharing, setLooks] = useState(0); // counts up to look at the share tunnel again
  const [copied, setCopied] = useState(false);

  const load = (before?: number) =>
    api.audit({ action: group, actor, before }).then(
      (r) => {
        setEvents((old) => (before ? [...old, ...r.events] : r.events));
        setNext(r.next);
      },
      (e) => setError(e.message),
    );

  useEffect(() => {
    ssoProviders().then(setProviders);
  }, []);
  // Who would have to set it up: people with a password and no second step.
  useEffect(() => {
    api.members().then((all) => setWithout(all.filter((m) => m.has_password && !m.mfa).map((m) => m.name)), () => {});
  }, [api]);
  // While the share tunnel starts, look again every few seconds so its address fills in by itself.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = () =>
      api.share().then(
        (s) => {
          if (stop) return;
          setShare(s);
          if (s.state === 'starting') timer = setTimeout(look, 3000);
        },
        () => !stop && setShare({ state: 'off' }),
      );
    look();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [api, sharing]);
  const setSharing = (on: boolean) => api.setShare(on).then(() => setLooks((n) => n + 1), (e) => setError(e.message));
  useEffect(() => {
    const t = setTimeout(() => load(), 250);
    return () => clearTimeout(t);
  }, [api, group, actor]);

  if (!ws || (ws.role !== 'admin' && ws.role !== 'owner')) return <p className="meta">Only admins and owners can see security settings.</p>;

  const toggle = async () => {
    setError('');
    try {
      setRequired((await api.setSsoRequired(!required)).ssoRequired);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const toggleTwoStep = async () => {
    setError('');
    try {
      setTwoStep((await api.setTwoStepRequired(!twoStep)).mfaRequired);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const exportCsv = async () => {
    try {
      const blob = await api.auditCsv({ action: group, actor });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `trace-audit-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const copyShare = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError(tr('Could not copy. Select the address and copy it instead.'));
    }
  };

  const signedInWith = tr(me.authMethod === 'password' ? 'a password' : me.authMethod === 'google' ? 'Google' : me.authMethod === 'saml' ? 'single sign-on (SAML)' : 'Microsoft');

  return (
    <div className="board-page">
      <div className="board-head">
        <span className="board-icon security">
          <Icon name="shield" />
        </span>
        <div>
          <h2>Security</h2>
          <p className="meta">
            {ws.name} · you signed in with {signedInWith}
          </p>
        </div>
      </div>
      {error && <p className="error">{error}</p>}

      <div className="board-grid">
        <section className="wcard" style={{ gridColumn: 'span 4' }}>
          <header>
            <Icon name="key" />
            <h3>Sign-in</h3>
          </header>
          <div className="policy">
            <div>
              <b>Require single sign-on</b>
              <p className="meta">
                When on, people who signed in with a password, and tokens made from such a sign-in, can’t open this workspace.
                {providers.length
                  ? ` This server offers ${providers.map((p) => (p.id === 'saml' ? `${p.name} (SAML)` : p.name)).join(', ')}.`
                  : ' Set up Google, Microsoft or SAML sign-in on the server first.'}
              </p>
            </div>
            <button
              className={`switch ${required ? 'on' : ''}`}
              role="switch"
              aria-checked={required}
              disabled={ws.role !== 'owner' || (!required && !providers.length)}
              title={ws.role !== 'owner' ? 'Only an owner can change this' : undefined}
              onClick={toggle}
            >
              <span />
            </button>
          </div>
          <div className="policy">
            <div>
              <b>Require two-step sign-in</b>
              <p className="meta">
                When on, people who sign in with a password also need a code from their phone. Without it, they and their tokens can’t open this
                workspace. Google, Microsoft and SAML sign-ins have a second step of their own.
                {without.length > 0 && ` Not set up yet: ${without.slice(0, 5).join(', ')}${without.length > 5 ? ` and ${without.length - 5} more` : ''}.`}
              </p>
            </div>
            <button
              className={`switch ${twoStep ? 'on' : ''}`}
              role="switch"
              aria-checked={twoStep}
              aria-label="Require two-step sign-in"
              disabled={ws.role !== 'owner'}
              title={ws.role !== 'owner' ? 'Only an owner can change this' : undefined}
              onClick={toggleTwoStep}
            >
              <span />
            </button>
          </div>
        </section>

        <section className="wcard share-card" style={{ gridColumn: 'span 4' }}>
          <header>
            <Icon name="globe" />
            <h3>Open Trace from another computer</h3>
          </header>
          {share?.state === 'ready' ? (
            <>
              <div className="share-url">
                <span className="dot ok" />
                <a className="mono" href={share.url} target="_blank" rel="noreferrer">
                  {share.url}
                </a>
                <button onClick={() => copyShare(share.url)}>{copied ? 'Copied' : 'Copy'}</button>
              </div>
              <p className="meta">
                Anyone with this address sees the Trace sign-in page and needs an account to get in. New accounts can’t be made
                through it, so invite people under Settings, People first. The address changes when the share tunnel restarts.{' '}
                {!share.control && <>Close it with <span className="mono">docker compose stop share</span>.</>}
              </p>
              {share.control && ws.role === 'owner' && <button onClick={() => void setSharing(false)}>Stop sharing</button>}
            </>
          ) : share?.state === 'starting' ? (
            <>
              <p className="meta">
                <span className="dot" /> The share tunnel is starting. Its address shows here in a few seconds.
              </p>
              {share.control && ws.role === 'owner' && <button onClick={() => void setSharing(false)}>Stop sharing</button>}
            </>
          ) : share?.control ? (
            <>
              <p className="meta">
                Trace runs on this Mac, and only this Mac can open it. Sharing gives it a public https address, through Cloudflare, that
                works from anywhere while Trace is open. People still sign in. It stops when you quit Trace.
              </p>
              {share.problem && <p className="error" role="alert">{share.problem}</p>}
              <button className="primary" disabled={ws.role !== 'owner'} title={ws.role !== 'owner' ? 'Only an owner can change this' : undefined} onClick={() => void setSharing(true)}>
                Start sharing
              </button>
            </>
          ) : (
            <p className="meta">
              On the same Wi-Fi, open <span className="mono">http://&lt;this computer’s IP&gt;:8080</span> (on a Mac,{' '}
              <span className="mono">ipconfig getifaddr en0</span> prints it). From anywhere else, start Trace’s share tunnel on the
              computer that runs Trace with <span className="mono">docker compose --profile share up -d</span>, and its public https
              address shows here. People still sign in.
            </p>
          )}
        </section>

        <section className="wcard" style={{ gridColumn: 'span 4' }}>
          <header>
            <Icon name="list" />
            <h3>Audit log</h3>
            <span className="tools">
              <button onClick={exportCsv}>Export CSV</button>
            </span>
          </header>
          <div className="audit-filters">
            <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Activity">
              {GROUPS.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </select>
            <input placeholder="Filter by person or agent" value={actor} onChange={(e) => setActor(e.target.value)} />
            <span className="meta">The log can’t be edited. Sign-ins show for every workspace the person belongs to.</span>
          </div>
          <table className="audit">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>What</th>
                <th>From</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="meta nowrap">{new Date(e.at).toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                  <td>{e.actor}</td>
                  <td>
                    <span className={`audit-dot ${tone(e.action)}`} /> {describe(e)}
                  </td>
                  <td className="meta">
                    {e.ip}
                    {e.user_agent && <span> · {browser(e.user_agent)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!events.length && <p className="meta">Nothing matches.</p>}
          {next && (
            <button className="link more" onClick={() => load(next)}>
              Show older
            </button>
          )}
        </section>
      </div>
    </div>
  );
}

import { tr } from './i18n';
import { useCallback, useEffect, useState } from 'react';
import type { Api, BrowsedRepo, ConnectedRepo, RepoSettings } from './api';
import { Icon } from './icons';

const HEALTH: Record<ConnectedRepo['health'], { label: string; tone: string }> = {
  healthy: { label: tr('Working'), tone: 'good' },
  waiting: { label: tr('Waiting for the first delivery'), tone: 'wait' },
  failing: { label: tr('Needs attention'), tone: 'bad' },
  missing: { label: tr('Webhook removed in GitHub'), tone: 'bad' },
  token: { label: tr('Token no longer works'), tone: 'bad' },
};

const EVENT: Record<string, string> = {
  ping: 'test', push: 'push', pull_request: tr('pull request'), create: tr('new branch'), delete: tr('deleted branch'),
  workflow_run: 'build', deployment_status: 'deployment',
};

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return tr('just now');
  if (m < 60) return tr(`${m}m ago`);
  if (m < 60 * 24) return tr(`${Math.round(m / 60)}h ago`);
  return tr(`${Math.round(m / 1440)}d ago`);
};

/** Same rule as the server: GitHub can't post to the person's own machine or private network. */
const reachable = (url: string) => {
  try {
    const h = new URL(url).hostname;
    return !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)|\.local$|\.localhost$|\.internal$/.test(h);
  } catch {
    return false;
  }
};

const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';
const CLASSIC_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=admin:org_hook&description=Trace';

/** Same reading as the server: an organization (`acme`, `github.com/orgs/acme`) or a repository (`acme/shop`). */
export function targetOf(input: string): { kind: 'repo' | 'org'; name: string } | null {
  const s = input.trim().replace(/^git@[^:]+:/, '').replace(/^https?:\/\/(www\.)?[^/]+\//, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  if (!s) return null;
  const parts = s.split('/');
  if (parts[0] === 'orgs') return parts[1] ? { kind: 'org', name: parts[1] } : null;
  if (parts.length === 1) return { kind: 'org', name: parts[0] };
  return { kind: 'repo', name: `${parts[0]}/${parts[1].replace(/\.git$/, '')}` };
}

/** The port of a local address, for the ngrok command. */
const portOf = (url: string) => {
  try {
    const u = new URL(url);
    return u.port || (u.protocol === 'https:' ? '443' : '80');
  } catch {
    return '8080';
  }
};

/**
 * Project settings, Repositories: connect a GitHub repository and Trace makes its webhook with
 * every event the Development panel reads, then shows whether deliveries arrive.
 */
export function RepositoriesEditor({ api, projectKey, children }: { api: Api; projectKey: string; children?: React.ReactNode }) {
  const [s, setS] = useState<RepoSettings | null>(null);
  const [adding, setAdding] = useState(false);
  const [repo, setRepo] = useState('');
  const [token, setToken] = useState('');
  const [base, setBase] = useState('');
  const [busy, setBusy] = useState('');
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  // When an organization webhook isn't possible: the organization's repositories to pick from.
  const [canPick, setCanPick] = useState(false);
  // When the organization uses single sign-on: GitHub's link to authorize the token for it.
  const [ssoUrl, setSsoUrl] = useState('');
  const [picking, setPicking] = useState<{ owner: string; repos: BrowsedRepo[] } | null>(null);
  const [picked, setPicked] = useState<string[]>([]);

  const load = useCallback(async () => {
    const next = await api.repositories(projectKey);
    setS(next);
    // Trace's tunnel, when it runs, is the address to use unless someone typed a public one.
    const tunnel = next.tunnel?.state === 'ready' ? next.tunnel.url : '';
    setBase((b) => (tunnel && !reachable(b) ? tunnel : b || next.webhookUrl.replace(/\/v1\/hooks\/github\/.*$/, '')));
    if (!next.repositories.length) setAdding(true);
  }, [api, projectKey]);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);
  // While past work comes in, look again every few seconds to show how far it got.
  const backfilling = !!s?.repositories.some((r) => r.backfill?.state === 'running');
  useEffect(() => {
    if (!backfilling) return;
    const t = setInterval(() => void load().catch(() => {}), 2500);
    return () => clearInterval(t);
  }, [backfilling, load]);
  // While the tunnel starts, look again every few seconds so its address fills in by itself.
  const tunnelState = s?.tunnel?.state;
  useEffect(() => {
    if (tunnelState !== 'starting') return;
    const t = setInterval(() => void load().catch(() => {}), 3000);
    return () => clearInterval(t);
  }, [tunnelState, load]);

  const run = async (what: string, fn: () => Promise<string>) => {
    setBusy(what);
    setError('');
    setNote('');
    setCanPick(false);
    setSsoUrl('');
    try {
      const done = await fn();
      await load();
      setNote(done);
    } catch (e) {
      setError((e as Error).message);
      const body = (e as { body?: { pickRepos?: boolean; ssoUrl?: string } }).body;
      setCanPick(!!body?.pickRepos);
      setSsoUrl(body?.ssoUrl?.startsWith('https://') ? body.ssoUrl : '');
    } finally {
      setBusy('');
    }
  };

  if (!s) return error ? <p className="error">{error}</p> : null;
  const hookPath = s.webhookUrl.replace(/^.*(\/v1\/hooks\/github\/.*)$/, '$1');
  const target = `${base.replace(/\/+$/, '')}${hookPath}`;
  const tunnelUrl = s.tunnel?.state === 'ready' ? s.tunnel.url : '';
  const what = targetOf(repo);
  const isOrg = what?.kind === 'org';

  const browse = () =>
    run('browse', async () => {
      const r = await api.browseRepos(projectKey, repo, token);
      setPicking({ owner: r.owner, repos: r.repositories });
      setPicked(r.repositories.filter((x) => x.admin !== false && !x.connectedTo && !x.archived).slice(0, 10).map((x) => x.fullName));
      return '';
    });
  const connectPicked = () =>
    run('connect-many', async () => {
      const done: string[] = [];
      const failed: string[] = [];
      for (const name of picked) {
        try {
          await api.connectRepo(projectKey, { repo: name, token, baseUrl: base });
          done.push(name);
        } catch (e) {
          failed.push(`${name}: ${(e as Error).message}`);
        }
      }
      setPicking(null);
      setPicked([]);
      if (!failed.length) {
        setToken('');
        setRepo('');
        setAdding(false);
      }
      return tr(`${failed.length ? '!' : ''}Connected ${done.length} of ${done.length + failed.length} repositories.${failed.length ? ` ${failed.join(' ')}` : ''}`);
    });

  return (
    <>
      <section className="tile wide repos">
        <h3>Repositories</h3>
        <p className="meta">
          Connect a GitHub organization or repository and Trace sets up its webhook for you. From then on, every branch,
          commit and pull request that names an item, such as <span className="mono">{projectKey}-12</span>, links to it by
          itself, with its builds and deployments. An organization needs one webhook for all of its repositories.
        </p>
        {!s.serverReady && <p className="error">The server needs TRACE_SECRET_KEY set before it can connect GitHub.</p>}

        {s.repositories.length > 0 && (
          <ul className="repo-list">
            {s.repositories.map((r) => (
              <li key={r.id} className={`repo-row ${HEALTH[r.health].tone}`}>
                <div className="repo-head">
                  <Icon name={r.kind === 'org' ? 'folder' : 'branch'} />
                  <a href={r.htmlUrl} target="_blank" rel="noreferrer" className="repo-name">
                    {r.repo}
                  </a>
                  {r.kind === 'org' && <span className="label repo-org-label">organization · all repositories</span>}
                  <span className={`repo-health ${HEALTH[r.health].tone}`}>
                    <i /> {HEALTH[r.health].label}
                  </span>
                  <span className="spacer" />
                  <button
                    className="ghost"
                    disabled={!!busy || r.backfill?.state === 'running'}
                    title="Link pull requests, branches and commits from the last 90 days to the tickets they name"
                    onClick={() => run(`past-${r.id}`, async () => {
                      await api.backfillRepo(projectKey, r.id, 90);
                      return '';
                    })}
                  >
                    {r.backfill?.state === 'running' ? 'Bringing in…' : 'Bring in past work'}
                  </button>
                  <button className="ghost" disabled={!!busy} onClick={() => run(`test-${r.id}`, async () => {
                    const after = await api.checkRepo(projectKey, r.id, true);
                    return tr(after.health === 'healthy' ? `GitHub sent a test to Trace and it arrived.` : `!The test did not arrive. ${after.healthDetail ?? ''}`);
                  })}>
                    {busy === `test-${r.id}` ? 'Sending…' : 'Send test'}
                  </button>
                  <button className="ghost" disabled={!!busy} onClick={() => run(`check-${r.id}`, async () => {
                    await api.checkRepo(projectKey, r.id);
                    return tr(`Checked ${r.repo} with GitHub.`);
                  })}>
                    {busy === `check-${r.id}` ? 'Checking…' : 'Check again'}
                  </button>
                  <button className="ghost danger" disabled={!!busy} onClick={() => setRemoving(r.id)}>
                    Disconnect
                  </button>
                </div>
                <div className="meta repo-facts">
                  {r.lastDeliveryAt ? (
                    <>Last delivery: {EVENT[r.lastEvent ?? ''] ?? r.lastEvent}, {ago(r.lastDeliveryAt)}</>
                  ) : (
                    <>Nothing received yet</>
                  )}
                  {' · '}connected by {r.connectedBy} {ago(r.connectedAt)}
                  {r.defaultBranch && <> · default branch <span className="mono">{r.defaultBranch}</span></>}
                </div>
                {r.healthDetail && (
                  <p className="repo-detail">
                    {r.healthDetail.split(/(https:\/\/\S+?)(?=,?\s|$)/).map((part, i) =>
                      part.startsWith('https://') ? (
                        <a key={i} href={part} target="_blank" rel="noreferrer">
                          {part.includes('/sso') ? 'this link' : part}
                        </a>
                      ) : (
                        part
                      ),
                    )}
                  </p>
                )}
                {r.backfill && (
                  <p className={`repo-detail repo-backfill ${r.backfill.state}`}>
                    <b>{r.backfill.state === 'running' ? 'Bringing in past work' : r.backfill.state === 'done' ? 'Past work' : 'Past work failed'}:</b>{' '}
                    {r.backfill.detail} {r.backfill.state !== 'running' && <span className="meta">({ago(r.backfill.at)})</span>}
                  </p>
                )}
                {r.health !== 'healthy' && !reachable(r.webhookUrl) && (
                  <p className="repo-detail warn-line">
                    GitHub is sending to <span className="mono">{r.webhookUrl}</span>, which is on your own computer, so nothing
                    can arrive. {tunnelUrl ? (
                      <>Connect it again: Trace's secure tunnel is running and fills in its address.</>
                    ) : (
                      <>
                        {s.tunnel?.control ? (
                          <>Choose Connect repository, open the secure tunnel there, and connect again.</>
                        ) : (
                          <>
                            Start Trace's secure tunnel (<span className="mono">docker compose --profile tunnel up -d</span>) or your own
                            (<span className="mono">ngrok http {portOf(r.webhookUrl)}</span>), then connect again.
                          </>
                        )}
                      </>
                    )}
                  </p>
                )}
                {removing === r.id && (
                  <div className="repo-confirm">
                    <span>Remove Trace's webhook from {r.repo}? Links already made stay on their items.</span>
                    <button className="danger" disabled={!!busy} onClick={() => run(`rm-${r.id}`, async () => {
                      const out = await api.disconnectRepo(projectKey, r.id);
                      setRemoving('');
                      return tr(out.removedFromGithub
                        ? `Disconnected ${r.repo} and removed its webhook.`
                        : `Disconnected ${r.repo}. GitHub refused to remove the webhook, so delete it in the repository's settings.`);
                    })}>
                      {busy === `rm-${r.id}` ? 'Disconnecting…' : 'Disconnect'}
                    </button>
                    <button className="ghost" onClick={() => setRemoving('')}>Cancel</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {note && <p className={note.startsWith('!') ? 'warn-line' : 'ok-note'}>{note.replace(/^!/, '')}</p>}
        {error && <p className="error">{error}</p>}
        {ssoUrl && (
          <p className="repo-sso">
            <a className="button primary" href={ssoUrl} target="_blank" rel="noreferrer">
              Authorize token for SSO
            </a>
            <span className="meta">Opens GitHub. Sign in with your organization's SSO, press Authorize, then come back and connect again.</span>
          </p>
        )}

        {!adding && s.serverReady && (
          <button className="primary" onClick={() => setAdding(true)}>
            <Icon name="plus" /> Connect repository
          </button>
        )}

        {adding && s.serverReady && (
          <form
            className="repo-connect"
            onSubmit={(e) => {
              e.preventDefault();
              run('connect', async () => {
                const r = await api.connectRepo(projectKey, { repo, token, baseUrl: base });
                setRepo('');
                setToken('');
                setAdding(false);
                return tr(r.health === 'healthy'
                  ? `Connected ${r.repo}. GitHub's first delivery arrived, so links will start showing.`
                  : `!Connected ${r.repo}, but it isn't working yet. ${r.healthDetail ?? ''}`);
              });
            }}
          >
            <h4>Connect GitHub</h4>
            <ol className="repo-steps">
              <li>
                <label>
                  <b>Organization or repository</b>
                  <input value={repo} onChange={(e) => { setRepo(e.target.value); setPicking(null); setCanPick(false); }} placeholder="acme, acme/shop, or paste a GitHub link" spellCheck={false} autoFocus />
                </label>
                {what && (
                  <p className="meta">
                    {isOrg ? (
                      <>
                        <b>Organization {what.name}:</b> one webhook covers every repository in it, including ones added later.
                      </>
                    ) : (
                      <>
                        <b>Repository {what.name}</b>. To cover every repository in {what.name.split('/')[0]}, enter just{' '}
                        <span className="mono">{what.name.split('/')[0]}</span>.
                      </>
                    )}
                  </p>
                )}
              </li>
              <li>
                <label>
                  <b>GitHub token</b>
                  <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_…" autoComplete="off" />
                </label>
                {isOrg ? (
                  <p className="meta">
                    <a href={TOKEN_URL} target="_blank" rel="noreferrer">Make a fine-grained token</a> with{' '}
                    <b>{what?.name}</b> as its resource owner and the organization permission <b>Webhooks: Read and write</b>, or a{' '}
                    <a href={CLASSIC_TOKEN_URL} target="_blank" rel="noreferrer">classic token with admin:org_hook</a>. Only owners of
                    the organization can. Not an owner? Connect the repositories you admin instead; Trace offers them if the
                    organization webhook is refused. If the organization uses single sign-on (SSO), authorize the token for it too
                    (Configure SSO &gt; Authorize on GitHub's token page); Trace gives you the link if it's needed. Trace keeps the
                    token encrypted and uses it only to set up, check and remove the webhook.
                  </p>
                ) : (
                  <p className="meta">
                    <a href={TOKEN_URL} target="_blank" rel="noreferrer">Make a fine-grained token on GitHub</a>. Give it access to
                    this repository, with the permission <b>Webhooks: Read and write</b>. You need to be an admin of the
                    repository. Trace keeps the token encrypted and uses it only to set up, check and remove the webhook.
                  </p>
                )}
              </li>
              <li>
                <label>
                  <b>Trace address GitHub will call</b>
                  <input value={base} onChange={(e) => setBase(e.target.value)} placeholder="https://trace.example.com" spellCheck={false} />
                </label>
                {tunnelUrl && base.replace(/\/+$/, '') === tunnelUrl ? (
                  <p className="meta repo-tunnel-on">
                    <span className="dot ok" /> Trace's secure tunnel. GitHub will post to <span className="mono">{target}</span>. Only
                    webhook addresses are open through it, not Trace itself. When the tunnel restarts with a new address, Trace
                    moves your webhooks to it.
                  </p>
                ) : reachable(target) ? (
                  <p className="meta">
                    GitHub will post to <span className="mono">{target}</span>.
                  </p>
                ) : (
                  <div className="repo-local">
                    <b>GitHub can't reach this address.</b> It's on your own computer or private network, so GitHub's
                    deliveries would fail and nothing would link.
                    {tunnelUrl ? (
                      <div className="repo-tunnel-offer">
                        Trace's secure tunnel is running at <span className="mono">{tunnelUrl}</span>
                        <button type="button" className="primary" onClick={() => setBase(tunnelUrl)}>
                          Use secure tunnel
                        </button>
                      </div>
                    ) : s.tunnel?.state === 'starting' ? (
                      <div className="repo-tunnel-offer">Trace's secure tunnel is starting. Its address fills in here in a few seconds.</div>
                    ) : (
                      <>
                        {' '}Let Trace open a secure tunnel for you. No account or setup needed:
                        {s.tunnel?.control ? (
                          <div className="repo-tunnel-offer">
                            {s.tunnel.state === 'off' && s.tunnel.problem && <span className="error" role="alert">{s.tunnel.problem}</span>}
                            <button
                              type="button"
                              className="primary"
                              onClick={() => void api.setWebhookTunnel(true).then(() => load()).catch((e) => setError(e.message))}
                            >
                              Open secure tunnel
                            </button>
                          </div>
                        ) : <ol>
                          <li>
                            In the Trace folder, run <code className="mono">docker compose --profile tunnel up -d</code>.
                          </li>
                          <li>
                            <button type="button" className="ghost" disabled={!!busy} onClick={() => void load().catch((e) => setError(e.message))}>
                              Check again
                            </button>{' '}
                            Trace fills in the tunnel's https address by itself.
                          </li>
                        </ol>}
                        <p className="repo-local-alt">
                          Or use the address people open Trace at on the internet, or your own tunnel:{' '}
                          <code className="mono">ngrok http {portOf(target)}</code>, then paste the https address it prints.
                        </p>
                      </>
                    )}
                  </div>
                )}
              </li>
            </ol>
            <p className="meta">
              Trace turns on the events it reads: {s.events.join(', ')}. If it already has a webhook to this address, Trace
              updates it instead of adding a second one.
            </p>
            <div className="actions">
              <button className="primary" disabled={!!busy || !repo.trim() || token.trim().length < 10}>
                {busy === 'connect' ? 'Connecting…' : isOrg ? `Connect organization` : 'Connect'}
              </button>
              {isOrg && !canPick && (
                <button type="button" className="ghost" disabled={!!busy || token.trim().length < 10} onClick={browse}>
                  {busy === 'browse' ? 'Loading…' : 'Pick repositories instead'}
                </button>
              )}
              {s.repositories.length > 0 && (
                <button type="button" className="ghost" onClick={() => setAdding(false)}>
                  Cancel
                </button>
              )}
            </div>
            {canPick && !picking && (
              <p className="repo-pick-offer">
                <button type="button" className="primary" disabled={!!busy} onClick={browse}>
                  {busy === 'browse' ? 'Loading…' : `Pick ${what?.name.split('/')[0] ?? 'its'} repositories instead`}
                </button>
                <span className="meta"> Trace adds a webhook to each repository you choose, with the same token.</span>
              </p>
            )}
            {picking && (
              <div className="repo-picker">
                <div className="repo-picker-head">
                  <b>{picking.owner}'s repositories</b>
                  <span className="meta"> · latest pushed first · {picked.length} chosen</span>
                </div>
                {picking.repos.length === 0 && <p className="meta">The token can't see any repositories in {picking.owner}.</p>}
                <ul>
                  {picking.repos.map((r) => {
                    const blocked = tr(r.admin === false ? 'no admin rights' : r.connectedTo && !r.here ? `connected to ${r.connectedTo}` : r.here ? 'connected here' : r.archived ? 'archived' : '');
                    return (
                      <li key={r.fullName} className={blocked ? 'blocked' : ''}>
                        <label>
                          <input
                            type="checkbox"
                            disabled={!!blocked}
                            checked={picked.includes(r.fullName)}
                            onChange={(e) => setPicked(e.target.checked ? [...picked, r.fullName] : picked.filter((x) => x !== r.fullName))}
                          />
                          <span className="mono">{r.fullName}</span>
                          {r.private && <span className="label">private</span>}
                          {blocked && <span className="meta"> {blocked}</span>}
                        </label>
                      </li>
                    );
                  })}
                </ul>
                <div className="actions">
                  <button type="button" className="primary" disabled={!!busy || !picked.length} onClick={connectPicked}>
                    {busy === 'connect-many' ? 'Connecting…' : `Connect ${picked.length} ${picked.length === 1 ? 'repository' : 'repositories'}`}
                  </button>
                  <button type="button" className="ghost" onClick={() => setPicking(null)}>Cancel</button>
                </div>
              </div>
            )}
          </form>
        )}
      </section>

      <section className="tile wide repos-how">
        <h3>How work links itself</h3>
        <p className="meta">Put the item's key anywhere in one of these, and it shows in that item's Development panel.</p>
        <ul className="repo-how">
          <li>
            <span className="meta">Branch name</span>
            <code className="mono">git checkout -b {projectKey}-12-refund-emails</code>
          </li>
          <li>
            <span className="meta">Commit message</span>
            <code className="mono">git commit -m "{projectKey}-12 send the refund email"</code>
          </li>
          <li>
            <span className="meta">Pull request title</span>
            <code className="mono">{projectKey}-12 Refund confirmation email</code>
          </li>
        </ul>
        <p className="meta">
          A commit that names no item shows on the item it most likely belongs to, under Suggested commits, for someone to link with one click.
        </p>
      </section>
      {children}
    </>
  );
}

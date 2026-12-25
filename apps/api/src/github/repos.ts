/** Pure helpers for connecting a GitHub repository to a project from Trace. */

/** Every event the Development panel reads: commits, pull requests, branches, builds and deployments. */
export const HOOK_EVENTS = ['push', 'pull_request', 'create', 'delete', 'workflow_run', 'deployment_status'] as const;

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const okName = (p?: string) => !!p && NAME.test(p) && p !== '.' && p !== '..';

/**
 * What people paste into "Repository or organization": `acme/shop`, `https://github.com/acme/shop(.git)`,
 * `git@github.com:acme/shop.git`, a page inside the repo; or an organization: `acme`,
 * `https://github.com/acme`, `https://github.com/orgs/acme` (and pages under it). Null when it is neither.
 */
export function parseTarget(input: string): { kind: 'repo' | 'org'; name: string } | null {
  let s = input.trim();
  s = s.replace(/^git@[^:]+:/, '').replace(/^ssh:\/\/git@[^/]+\//, '').replace(/^https?:\/\/(www\.)?[^/]+\//, '');
  s = s.replace(/[?#].*$/, '').replace(/\/+$/, '');
  const parts = s.split('/');
  if (parts[0] === 'orgs') return okName(parts[1]) ? { kind: 'org', name: parts[1] } : null;
  const [owner, name] = [parts[0], parts[1]?.replace(/\.git$/, '')];
  if (!okName(owner)) return null;
  if (parts.length === 1) return { kind: 'org', name: owner };
  return okName(name) ? { kind: 'repo', name: `${owner}/${name}` } : null;
}

/** `owner/name` from what people paste, or null when it isn't a repository (an organization included). */
export function parseRepo(input: string): string | null {
  const t = parseTarget(input);
  return t?.kind === 'repo' ? t.name : null;
}

/** The address GitHub posts to: the Trace address people open, plus this workspace's hook path. */
export function webhookUrl(base: string, workspaceId: string): string {
  return `${base.trim().replace(/\/+$/, '')}/v1/hooks/github/${workspaceId}`;
}

/** GitHub cannot reach addresses on the person's own machine or private network. */
export function reachableFromGithub(url: string): boolean {
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    host = u.hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
  if (host === '[::1]' || host.startsWith('[fc') || host.startsWith('[fd')) return false;
  return true;
}

export type Health = 'waiting' | 'healthy' | 'failing' | 'missing' | 'token';

/** What GitHub says about the hook's last delivery, with what Trace itself received. */
export interface HookView {
  active?: boolean;
  events?: string[];
  last_response?: { code: number | null; status?: string | null; message?: string | null };
}

/**
 * One health for the settings page. Trace receiving a delivery is proof enough; otherwise
 * GitHub's own record of its last attempt says whether it failed and why.
 */
export function healthOf(hook: HookView | 'missing' | 'token', lastDeliveryAt: Date | null): { health: Health; detail: string | null } {
  if (hook === 'missing') return { health: 'missing', detail: 'The webhook is gone from GitHub. Connect the repository again to make a new one.' };
  if (hook === 'token') return { health: 'token', detail: 'GitHub refused the saved token. It may have expired or lost access; connect again with a new one.' };
  const missing = HOOK_EVENTS.filter((e) => !(hook.events ?? []).includes(e) && !(hook.events ?? []).includes('*'));
  if (hook.active === false) return { health: 'failing', detail: 'The webhook is turned off in GitHub.' };
  const code = hook.last_response?.code ?? null;
  const status = hook.last_response?.status ?? null;
  if (code !== null && (code < 200 || code >= 300)) {
    const why = code === 401 ? 'Trace refused the signature, so the secret in GitHub is out of date. Check again to update it.' : `Trace answered ${code}.`;
    return { health: 'failing', detail: `GitHub's last delivery failed: ${why}` };
  }
  if (code === null && status && status !== 'unused' && !lastDeliveryAt) {
    return { health: 'failing', detail: `GitHub could not deliver: ${hook.last_response?.message || status}. Check that GitHub can reach the webhook address.` };
  }
  if (missing.length) return { health: 'failing', detail: `The webhook misses ${missing.join(', ')} events. Check again to add them.` };
  if (lastDeliveryAt || (code !== null && code >= 200 && code < 300)) return { health: 'healthy', detail: null };
  return { health: 'waiting', detail: 'Nothing has arrived yet. Send a test, or push a commit that names an item.' };
}

/**
 * The public https address of Trace's own tunnel (the `tunnel` service in docker-compose.yml, a
 * cloudflared quick tunnel), read from cloudflared's metrics server. `off` when no tunnel is set
 * up or running, `starting` while cloudflared has no address yet.
 */
export type TunnelState = { state: 'off'; problem?: string } | { state: 'starting' } | { state: 'ready'; url: string };

export async function readTunnel(metrics = process.env.TRACE_TUNNEL_METRICS): Promise<TunnelState> {
  if (!metrics?.trim()) return { state: 'off' };
  try {
    const res = await fetch(`${metrics.trim().replace(/\/+$/, '')}/quicktunnel`, { signal: AbortSignal.timeout(2000) });
    // Trace's Mac app says so while the tunnel is off, and why when it could not start.
    if (res.status === 404) return { state: 'off', ...(res.headers.get('x-trace-problem') ? { problem: res.headers.get('x-trace-problem')! } : {}) };
    if (!res.ok) return { state: 'starting' };
    const host = String(((await res.json()) as { hostname?: string })?.hostname ?? '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    return /^[a-z0-9.-]+$/i.test(host) && host.includes('.') ? { state: 'ready', url: `https://${host}` } : { state: 'starting' };
  } catch (err) {
    // No such host: the tunnel service isn't running (docker compose without --profile tunnel).
    const code = (err as { cause?: { code?: string } })?.cause?.code;
    return code === 'ENOTFOUND' || code === 'EAI_AGAIN' ? { state: 'off' } : { state: 'starting' };
  }
}

/** Trace's Mac app opens and closes the tunnels itself; with Docker a person starts them. */
export const canControlTunnels = () => !!process.env.TRACE_TUNNEL_CONTROL;

export async function setTunnel(name: 'hooks' | 'share', on: boolean): Promise<void> {
  const res = await fetch(`${process.env.TRACE_TUNNEL_CONTROL}/${name}?on=${on}`, {
    method: 'PUT', headers: { authorization: `Bearer ${process.env.TRACE_TUNNEL_CONTROL_TOKEN}` }, signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`the tunnel could not be changed: ${res.status}`);
}

/** Quick tunnel addresses change each time the tunnel restarts; these are the ones Trace may move. */
export function isTunnelUrl(url: string): boolean {
  try {
    return new URL(url).hostname.toLowerCase().endsWith('.trycloudflare.com');
  } catch {
    return false;
  }
}

/** A webhook address moved to the tunnel's new address, keeping the path. */
export function movedToTunnel(webhook: string, tunnel: string): string {
  const u = new URL(webhook);
  return `${tunnel.replace(/\/+$/, '')}${u.pathname}`;
}

/**
 * GitHub's answer when an organization uses SAML single sign-on and the token isn't authorized
 * for it yet: `X-GitHub-SSO: required; url=https://github.com/orgs/acme/sso?authorization_request=…`.
 * The url is where the person authorizes the token. Null for anything else.
 */
export function ssoUrlOf(header: string | null | undefined): string | null {
  const m = /^\s*required\s*;\s*url=(\S+)\s*$/i.exec(header ?? '');
  if (!m) return null;
  try {
    const u = new URL(m[1]);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

import { lookup } from 'node:dns/promises';

/** True for an address that belongs to the machine itself or a private/internal network. */
export function privateAddress(ip: string): boolean {
  if (ip.includes(':')) {
    const v = ip.toLowerCase();
    if (v.startsWith('::ffff:')) return privateAddress(v.slice(7));
    return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff');
  }
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19))
  );
}

export type Resolve = (host: string) => Promise<string[]>;

const realResolve: Resolve = async (host) => {
  try {
    return (await lookup(host, { all: true })).map((a) => a.address);
  } catch {
    // If the name does not resolve, the navigation fails on its own; nothing to block.
    return [];
  }
};

function ipLiteral(host: string): string | null {
  const h = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h) || h.includes(':')) return h;
  return null;
}

function localName(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'localhost' || h.endsWith('.localhost');
}

/** Whether a host names the machine itself or a private/internal network, resolving a name when needed. */
export async function internalHost(host: string, resolve: Resolve = realResolve): Promise<boolean> {
  if (localName(host)) return true;
  const lit = ipLiteral(host);
  if (lit) return privateAddress(lit);
  const addrs = await resolve(host);
  return addrs.length > 0 && addrs.some(privateAddress);
}

/**
 * Why a run may not open `target`, or null when it may.
 *
 * A run that tests an internal site (its base address is localhost or a private
 * network) is meant to reach internal addresses, so nothing is blocked. A run
 * that tests a public site has no reason to reach the machine itself or a
 * private network, so that is refused: it stops a test author from turning the
 * shared runner into a probe of internal services or cloud metadata.
 */
export async function blockedReason(target: URL, baseUrl: string, resolve: Resolve = realResolve): Promise<string | null> {
  let baseHost = '';
  try {
    baseHost = new URL(baseUrl).hostname;
  } catch {
    baseHost = '';
  }
  if (baseHost && (await internalHost(baseHost, resolve))) return null;
  if (await internalHost(target.hostname, resolve)) {
    return `${target.hostname} is a private or internal address; this run opens ${baseHost || 'a public site'}, so it cannot be reached`;
  }
  return null;
}

/** Just enough of a Playwright route to block a request; also satisfied by a test double. */
export interface RouteLike {
  request(): { url(): string };
  abort(errorCode?: string): Promise<void> | void;
  continue(): Promise<void> | void;
}
export interface Routable {
  route(url: string, handler: (route: RouteLike) => unknown): Promise<void> | void;
}

/**
 * Closes the gap the per-step check leaves: a page of a public site that *redirects* to an internal
 * address, or pulls a subresource from one, is refused at the browser context itself. Every request
 * — navigation, redirect target or subresource — whose host is the machine itself or a private
 * network is aborted. A run whose own site is local/internal installs no guard, so development and
 * internal testing are unchanged.
 */
export async function installReachabilityGuard(context: Routable, baseUrl: string, resolve: Resolve = realResolve): Promise<void> {
  let baseHost = '';
  try {
    baseHost = new URL(baseUrl).hostname;
  } catch {
    baseHost = '';
  }
  if (baseHost && (await internalHost(baseHost, resolve))) return;
  const seen = new Map<string, boolean>();
  await context.route('**/*', async (route) => {
    let host = '';
    try {
      host = new URL(route.request().url()).hostname;
    } catch {
      return route.continue();
    }
    if (!host) return route.continue();
    let internal = seen.get(host);
    if (internal === undefined) {
      internal = await internalHost(host, resolve);
      seen.set(host, internal);
    }
    return internal ? route.abort('blockedbyclient') : route.continue();
  });
}

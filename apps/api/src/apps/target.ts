import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export class TargetError extends Error {}

const extraHosts = (raw = process.env.WEBHOOK_EXTRA_HOSTS ?? '') =>
  raw.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);

const hostMatches = (host: string, pattern: string) =>
  pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) && host.length > pattern.length - 1 : host === pattern;

/**
 * Checks an address an admin pasted in before it is stored. It must be https, without a
 * user name, and on one of the app's hosts when the app names them (hooks.slack.com for
 * Slack). WEBHOOK_EXTRA_HOSTS (comma-separated host[:port]) lets other hosts through,
 * over http too, such as a server inside your network or a test receiver.
 */
export function checkUrl(raw: string, hosts: string[], extra = process.env.WEBHOOK_EXTRA_HOSTS): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new TargetError('enter the full address, starting with https://');
  }
  if (url.username || url.password) throw new TargetError('leave the user name and password out of the address');
  const allowed = extraHosts(extra).includes(url.host.toLowerCase());
  if (allowed) {
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new TargetError('the address must start with https://');
    return url;
  }
  if (url.protocol !== 'https:') throw new TargetError('the address must start with https://');
  if (url.port && url.port !== '443') throw new TargetError('the address must use the standard https port');
  const host = url.hostname.toLowerCase();
  if (hosts.length && !hosts.some((p) => hostMatches(host, p))) {
    throw new TargetError(`the address must be on ${hosts.join(' or ')}`);
  }
  if (isIP(host.replace(/^\[|\]$/g, '')) || host === 'localhost' || !host.includes('.')) {
    throw new TargetError('use a public host name, not an IP address or local name');
  }
  return url;
}

/** True for loopback, private, link-local, CGNAT, multicast and other non-public addresses. */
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

/**
 * Checks again just before sending, where DNS can have changed: a public host name that
 * now points inside the network is refused, unless it is in WEBHOOK_EXTRA_HOSTS.
 */
export async function checkResolves(url: URL, extra = process.env.WEBHOOK_EXTRA_HOSTS): Promise<void> {
  if (extraHosts(extra).includes(url.host.toLowerCase())) return;
  const found = await lookup(url.hostname, { all: true }).catch(() => {
    throw new TargetError(`can't find ${url.hostname}`);
  });
  if (found.some((a) => privateAddress(a.address))) {
    throw new TargetError(`${url.hostname} points inside the network; add it to WEBHOOK_EXTRA_HOSTS if that is intended`);
  }
}

/** A safe-to-show version of an address: host and the last few characters. */
export const urlHint = (url: URL) => {
  const rest = `${url.pathname}${url.search}`;
  return `${url.host}/…${rest.slice(-4)}`;
};

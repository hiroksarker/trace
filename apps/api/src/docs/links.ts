/**
 * Links to Atlassian (Confluence pages, Jira issues, Confluence files) inside Docs pages, and the
 * Trace page, work item or file each one has a copy in. Pages are shown with their links pointed
 * at those copies, so people who can't sign in to Atlassian still get somewhere. The stored page
 * is left as it is: its history, search and the next Confluence sync stay the same, and a link
 * starts working as soon as the page or issue it names arrives in Trace.
 */

/** What a link names, read from its address. */
export type AtlassianTarget =
  /** A Confluence page or blog post: its id when the address is on the connected site, and its title when the address has one. */
  | { kind: 'page'; id: string | null; title: string | null; space: string | null }
  | { kind: 'issue'; key: string }
  | { kind: 'file'; pageId: string; name: string };

/** Where a link goes in Trace. */
export interface LinkTarget {
  kind: 'page' | 'item' | 'file';
  /** SHOP-DOC-12, SHOP-7967, or the file's id. */
  ref: string;
  title: string;
}

const ISSUE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;

/**
 * A Confluence tiny link (/wiki/x/AbCd) is the page id's little-endian bytes in base64, with '/'
 * written '-', '+' written '_', and the trailing zero bytes left off.
 */
export function tinyLinkId(tiny: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,12}$/.test(tiny)) return null;
  const b64 = tiny.replace(/-/g, '/').replace(/_/g, '+').padEnd(12, 'A');
  const bytes = Buffer.from(b64, 'base64');
  let id = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) id = (id << 8n) | BigInt(bytes[i]);
  return id > 0n ? id.toString() : null;
}

/** The tiny link of a page id, as Confluence writes it (for tests and for checking the above). */
export function tinyLink(id: string): string {
  let n = BigInt(id);
  const bytes: number[] = [];
  for (let i = 0; i < 8; i++, n >>= 8n) bytes.push(Number(n & 0xffn));
  return Buffer.from(bytes).toString('base64').replace(/=+$/, '').replace(/A+$/, '').replace(/\//g, '-').replace(/\+/g, '_');
}

const words = (slug: string) => {
  try {
    return decodeURIComponent(slug.replace(/\+/g, ' ')).trim();
  } catch {
    return slug.replace(/\+/g, ' ').trim();
  }
};

/**
 * What an Atlassian address names: a page, an issue or a file. `site` is the Confluence site the
 * workspace is connected to: only addresses there are matched by page id, since another site's
 * ids are its own. Addresses elsewhere, and ones Trace can't follow (filters, dashboards), give null.
 */
export function parseAtlassianUrl(raw: string, site: string | null): AtlassianTarget | null {
  let url: URL;
  try {
    url = new URL(raw, site ?? undefined);
  } catch {
    return null;
  }
  const host = url.host.toLowerCase();
  const siteHost = site ? safeHost(site) : null;
  if (!host.endsWith('.atlassian.net') && host !== siteHost) return null;
  const own = host === siteHost;
  const path = url.pathname.replace(/\/+$/, '');

  const issue = /^\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)$/.exec(path)?.[1]?.toUpperCase()
    ?? /^\/jira\/.*\/issues?\/([A-Za-z][A-Za-z0-9_]*-\d+)$/.exec(path)?.[1]?.toUpperCase()
    ?? (url.searchParams.get('selectedIssue') ?? '').toUpperCase();
  if (issue && ISSUE.test(issue)) return { kind: 'issue', key: issue };

  const file = /^\/wiki\/download\/(?:attachments|thumbnails)\/(\d+)\/([^/]+)$/.exec(path);
  if (file) return own ? { kind: 'file', pageId: file[1], name: words(file[2].replace(/\+/g, '%2B')) } : null;

  let m = /^\/wiki\/spaces\/([^/]+)\/(?:pages|blog)\/(?:edit-v2\/)?(?:\d{4}\/\d{2}\/\d{2}\/)?(\d+)(?:\/([^/]+))?/.exec(path);
  if (m) return { kind: 'page', id: own ? m[2] : null, title: m[3] ? words(m[3]) : null, space: words(m[1]) };
  m = /^\/wiki\/(?:display|spaces)\/([^/]+)\/([^/]+)$/.exec(path);
  if (m && !/^(overview|pages|blog|calendars|settings|apps)$/.test(m[2])) return { kind: 'page', id: null, title: words(m[2]), space: words(m[1]) };
  m = /^\/wiki\/x\/([A-Za-z0-9_-]+)$/.exec(path);
  if (m) {
    const id = tinyLinkId(m[1]);
    return own && id ? { kind: 'page', id, title: null, space: null } : null;
  }
  const pageId = url.searchParams.get('pageId');
  if (/\/viewpage\.action$/.test(path) && pageId && /^\d+$/.test(pageId)) return own ? { kind: 'page', id: pageId, title: null, space: null } : null;
  return null;
}

const safeHost = (site: string) => {
  try {
    return new URL(site).host.toLowerCase();
  } catch {
    return null;
  }
};

/** How a page's links are keyed: the address without its #section (which may hold brackets that cut it short). */
export const linkKey = (url: string) => url.split('#')[0];

const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>()"'\]]+[^\s<>()"'\].,:;!?]/g;
/** Markdown link targets, which may be relative to the site (/wiki/...). */
const LINK_TARGET = /\]\((\/wiki\/[^\s)]+|https?:\/\/[^\s)]+)/g;

/** Every Atlassian-looking address in a page: in its Markdown, and in its document's links and images. */
export function pageUrls(body: string, content: unknown): string[] {
  const found = new Set<string>();
  for (const m of body.matchAll(URL_IN_TEXT)) found.add(m[0]);
  for (const m of body.matchAll(LINK_TARGET)) found.add(m[1]);
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    const node = n as { attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: unknown[] };
    for (const mark of node.marks ?? []) if (mark.type === 'link' && typeof mark.attrs?.href === 'string') found.add(mark.attrs.href);
    if (typeof node.attrs?.src === 'string') found.add(node.attrs.src);
    for (const c of node.content ?? []) walk(c);
  };
  walk(content);
  return [...found].filter((u) => /atlassian\.net|^\/wiki\//.test(u) || /^https?:\/\//.test(u)).slice(0, 2000);
}

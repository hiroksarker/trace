import { JiraError } from '../import/jira-api.js';

/**
 * Reads a Confluence Cloud site with the same email and API token as its Jira connection:
 * spaces, the pages and blog posts in them, folders, attachments and comments. Uses the v2 API,
 * plus v1 where v2 has no equivalent (CQL search and attachment downloads).
 */

type Fetch = typeof fetch;

export interface ConfluenceSpace {
  id: string;
  key: string;
  name: string;
  type: string;
  homepageId: string | null;
}

/** A page, blog post or folder as a list gives it: no body. */
export interface ConfluenceEntry {
  id: string;
  kind: 'page' | 'blogpost' | 'folder';
  title: string;
  parentId: string | null;
  parentType: string | null;
  position: number | null;
  version: number;
  authorId: string | null;
  createdAt: string | null;
}

export interface ConfluenceBody {
  id: string;
  title: string;
  version: number;
  /** Who saved this version, and when. */
  authorId: string | null;
  createdAt: string | null;
  doc: unknown;
  webui: string | null;
}

export interface ConfluenceAttachment {
  id: string;
  title: string;
  mediaType: string;
  fileSize: number;
  /** The media id the page's images point at. */
  fileId: string | null;
  version: number;
  webui: string | null;
}

export interface ConfluenceComment {
  id: string;
  /** The comment it answers, for a reply. */
  parentId: string | null;
  inline: boolean;
  /** For an inline comment: the passage it is about. */
  quote: string;
  resolved: boolean;
  authorId: string | null;
  createdAt: string | null;
  doc: unknown;
}

/** Hosts an attachment download may be sent on to: Atlassian's media service. Never with the token. */
export function mediaHostAllowed(host: string, site: string): boolean {
  const h = host.toLowerCase();
  if (h === new URL(site).host.toLowerCase()) return true;
  return /(^|\.)atlassian\.(com|net)$/.test(h) || /(^|\.)atl-paas\.net$/.test(h);
}

/** "/wiki/api/v2/...?cursor=x" or v1's "/rest/api/...": a path on the site, under /wiki. */
export function nextPath(next: unknown): string | null {
  if (typeof next !== 'string' || !next.startsWith('/')) return null;
  return next.startsWith('/wiki/') ? next : `/wiki${next}`;
}

/** Atlassian document JSON from a body that may hold it as a string. */
export function parseAdf(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw ?? '';
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export class ConfluenceClient {
  constructor(
    private readonly site: string,
    private readonly email: string,
    private readonly token: string,
    private readonly fetcher: Fetch = fetch,
    /** Waits between retries; tests pass a no-op. */
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  get address(): string {
    return this.site;
  }

  private get auth() {
    return `Basic ${Buffer.from(`${this.email}:${this.token}`).toString('base64')}`;
  }

  /** GET a path on the site; waits and tries again when Confluence asks it to slow down. */
  async get(path: string, query: Record<string, string> = {}): Promise<any> {
    const url = new URL(path, this.site);
    if (url.host !== new URL(this.site).host) throw new JiraError('Confluence pointed outside the site');
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetcher(url, {
          headers: { authorization: this.auth, accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        if (attempt < 2) {
          await this.sleep(1000 * (attempt + 1));
          continue;
        }
        throw new JiraError(`could not reach ${this.site}`);
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        const wait = Math.min(Number(res.headers.get('retry-after')) || 2 ** attempt * 2, 60);
        await res.body?.cancel().catch(() => undefined);
        await this.sleep(wait * 1000);
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        throw new JiraError('Confluence refused the email and API token; check that this account can see the space', 400);
      }
      if (res.status === 404) throw new JiraError('Confluence says it is not there, or this account cannot see it', 404);
      if (res.status === 429) throw new JiraError('Confluence is rate limiting; try again in a minute', 503);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const why = [body.message, ...(body.errors ?? []).map((e: { title?: string }) => e.title)].filter(Boolean).join('; ');
        throw new JiraError(why ? `Confluence says: ${why}`.slice(0, 300) : `Confluence answered ${res.status}`, res.status === 400 ? 400 : 502);
      }
      return res.json();
    }
  }

  /** Every result of a list, following its `next` links, up to `cap`. */
  private async all(path: string, query: Record<string, string>, cap = 100_000): Promise<any[]> {
    const out: any[] = [];
    let page = await this.get(path, query);
    for (;;) {
      out.push(...(page?.results ?? []));
      const next = nextPath(page?._links?.next);
      if (!next || out.length >= cap || !(page?.results ?? []).length) return out.slice(0, cap);
      page = await this.get(next);
    }
  }

  /** Spaces this account can see, global ones first, then by name. */
  async spaces(): Promise<ConfluenceSpace[]> {
    const list = await this.all('/wiki/api/v2/spaces', { limit: '250', status: 'current' }, 5000);
    return list
      .map((s) => ({
        id: String(s.id), key: String(s.key), name: String(s.name ?? s.key), type: String(s.type ?? 'global'),
        homepageId: s.homepageId ? String(s.homepageId) : null,
      }))
      .sort((a, b) => Number(a.type !== 'global') - Number(b.type !== 'global') || a.name.localeCompare(b.name));
  }

  async space(key: string): Promise<ConfluenceSpace> {
    const page = await this.get('/wiki/api/v2/spaces', { keys: key, limit: '1' });
    const s = page?.results?.[0];
    if (!s) throw new JiraError(`no Confluence space ${key}, or this account cannot see it`, 400);
    return { id: String(s.id), key: String(s.key), name: String(s.name ?? s.key), type: String(s.type ?? 'global'), homepageId: s.homepageId ? String(s.homepageId) : null };
  }

  private entry(kind: ConfluenceEntry['kind'], p: any): ConfluenceEntry {
    return {
      id: String(p.id), kind, title: String(p.title ?? 'Untitled'),
      parentId: p.parentId ? String(p.parentId) : null, parentType: p.parentType ? String(p.parentType) : null,
      position: num(p.position), version: Number(p.version?.number ?? 1),
      authorId: p.authorId ?? p.version?.authorId ?? null, createdAt: p.createdAt ?? null,
    };
  }

  /** Every current page and blog post in a space, without bodies. */
  async entries(spaceId: string): Promise<ConfluenceEntry[]> {
    const id = encodeURIComponent(spaceId);
    const pages = await this.all(`/wiki/api/v2/spaces/${id}/pages`, { limit: '250', status: 'current' });
    const posts = await this.all(`/wiki/api/v2/spaces/${id}/blogposts`, { limit: '250', status: 'current' });
    return [...pages.map((p) => this.entry('page', p)), ...posts.map((p) => this.entry('blogpost', p))];
  }

  async folder(id: string): Promise<ConfluenceEntry> {
    return this.entry('folder', await this.get(`/wiki/api/v2/folders/${encodeURIComponent(id)}`));
  }

  private base(kind: 'page' | 'blogpost', id: string) {
    if (!/^\d{1,20}$/.test(id)) throw new JiraError('not a Confluence id', 400);
    return `/wiki/api/v2/${kind === 'page' ? 'pages' : 'blogposts'}/${id}`;
  }

  async body(kind: 'page' | 'blogpost', id: string): Promise<ConfluenceBody> {
    const p = await this.get(this.base(kind, id), { 'body-format': 'atlas_doc_format' });
    return {
      id: String(p.id), title: String(p.title ?? 'Untitled'), version: Number(p.version?.number ?? 1),
      authorId: p.version?.authorId ?? p.authorId ?? null, createdAt: p.version?.createdAt ?? p.createdAt ?? null,
      doc: parseAdf(p.body?.atlas_doc_format?.value), webui: p._links?.webui ?? null,
    };
  }

  async attachments(kind: 'page' | 'blogpost', id: string): Promise<ConfluenceAttachment[]> {
    const list = await this.all(`${this.base(kind, id)}/attachments`, { limit: '250', status: 'current' }, 2000);
    return list.map((a) => ({
      id: String(a.id), title: String(a.title ?? 'file'), mediaType: String(a.mediaType ?? 'application/octet-stream'),
      fileSize: Number(a.fileSize ?? 0), fileId: a.fileId ? String(a.fileId) : null, version: Number(a.version?.number ?? 1),
      webui: a.webuiLink ?? a._links?.webui ?? null,
    }));
  }

  /** Every comment on a page or post: footer and inline, with their replies. */
  async comments(kind: 'page' | 'blogpost', id: string): Promise<ConfluenceComment[]> {
    const out: ConfluenceComment[] = [];
    const read = (c: any, inline: boolean, parentId: string | null): ConfluenceComment => ({
      id: String(c.id), parentId, inline,
      quote: inline ? String(c.properties?.inlineOriginalSelection ?? c.properties?.['inline-original-selection'] ?? '') : '',
      resolved: inline && /^(resolved|reopened-resolved)$/i.test(String(c.resolutionStatus ?? '')),
      authorId: c.version?.authorId ?? null, createdAt: c.version?.createdAt ?? null,
      doc: parseAdf(c.body?.atlas_doc_format?.value),
    });
    const q = { limit: '100', 'body-format': 'atlas_doc_format' };
    for (const inline of [false, true]) {
      const kindPath = inline ? 'inline-comments' : 'footer-comments';
      for (const c of await this.all(`${this.base(kind, id)}/${kindPath}`, q, 1000)) {
        out.push(read(c, inline, null));
        // Replies, one level as Confluence shows them.
        const replies = await this.all(`/wiki/api/v2/${kindPath}/${encodeURIComponent(String(c.id))}/children`, q, 500).catch(() => []);
        for (const r of replies) out.push(read(r, inline, String(c.id)));
      }
    }
    return out;
  }

  /**
   * Ids of the pages and posts in a space that got a comment or a file in the last `minutes`:
   * neither changes the page's version, so a later sync asks for them this way.
   */
  async touchedSince(spaceKey: string, minutes: number): Promise<Set<string>> {
    const cql = `space = "${spaceKey.replace(/"/g, '')}" AND type IN (comment, attachment) AND lastmodified >= now("-${Math.ceil(minutes)}m")`;
    const ids = new Set<string>();
    let page = await this.get('/wiki/rest/api/content/search', { cql, limit: '100', expand: 'container' });
    for (let i = 0; i < 200; i++) {
      for (const r of page?.results ?? []) if (r.container?.id) ids.add(String(r.container.id));
      const next = nextPath(page?._links?.next);
      if (!next || !(page?.results ?? []).length) break;
      page = await this.get(next);
    }
    return ids;
  }

  /** A person's name and, when their settings allow, email. */
  async user(accountId: string): Promise<{ name: string; email: string | null } | null> {
    try {
      const u = await this.get('/wiki/rest/api/user', { accountId });
      return { name: String(u.publicName ?? u.displayName ?? accountId), email: u.email || null };
    } catch {
      return null;
    }
  }

  /**
   * An attachment's bytes, up to `max`. Confluence sends the download on to its media service:
   * that hop is followed only to Atlassian hosts, and without the token, which the signed
   * address doesn't need. Returns null when the file is larger than `max`.
   */
  async download(containerId: string, attachmentId: string, max: number): Promise<Buffer | null> {
    if (!/^\d{1,20}$/.test(containerId) || !/^[\w-]{1,40}$/.test(attachmentId)) throw new JiraError('not a Confluence attachment', 400);
    let url = new URL(`/wiki/rest/api/content/${containerId}/child/attachment/${attachmentId}/download`, this.site);
    for (let hop = 0; hop < 5; hop++) {
      const own = url.host === new URL(this.site).host;
      let res: Response;
      try {
        res = await this.fetcher(url, {
          headers: own ? { authorization: this.auth } : {},
          redirect: 'manual',
          signal: AbortSignal.timeout(120_000),
        });
      } catch {
        throw new JiraError(`could not download ${attachmentId}`);
      }
      if (res.status >= 300 && res.status < 400) {
        const to = res.headers.get('location');
        await res.body?.cancel().catch(() => undefined);
        if (!to) throw new JiraError('Confluence sent a download nowhere');
        const next = new URL(to, url);
        if (next.protocol !== 'https:' && !own) throw new JiraError('Confluence sent a download to an insecure address');
        if (!mediaHostAllowed(next.host, this.site)) throw new JiraError(`Confluence sent a download to ${next.host}, which Trace does not follow`);
        url = next;
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new JiraError(`the download answered ${res.status}`);
      }
      const length = Number(res.headers.get('content-length'));
      if (length > max) {
        await res.body?.cancel().catch(() => undefined);
        return null;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.length;
        if (size > max) return null;
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    }
    throw new JiraError('the download was sent on too many times');
  }
}

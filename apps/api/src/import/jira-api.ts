import type { JiraFormField } from '../work-rules/create-form.js';
import type { CsvRecord } from './csv.js';
import { jiraExtras, jiraMarkdown } from './jira-extras.js';

/**
 * Talks to Jira Cloud's REST API (v3) with a person's email and API token, and turns
 * issues into the same records a CSV export gives, so one mapping serves both.
 */

export class JiraError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

/**
 * Checks a Jira site address. Only https://<site>.atlassian.net is allowed, so a saved
 * site can't point the server at internal hosts; JIRA_EXTRA_HOSTS (comma-separated
 * host[:port]) adds others, such as a test server.
 */
export function jiraSite(raw: string, extraHosts = process.env.JIRA_EXTRA_HOSTS ?? ''): string {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    throw new JiraError('enter your Jira address, such as https://acme.atlassian.net', 400);
  }
  const extra = extraHosts.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  const cloud = url.protocol === 'https:' && /^[a-z0-9][a-z0-9-]*\.atlassian\.net$/i.test(url.hostname) && !url.port;
  if (!cloud && !extra.includes(url.host.toLowerCase())) {
    throw new JiraError('Trace connects to Jira Cloud sites, such as https://acme.atlassian.net', 400);
  }
  if (url.username || url.password) throw new JiraError('leave the user name out of the address', 400);
  return `${url.protocol}//${url.host}`;
}

/** Plain text from Atlassian Document Format (descriptions and rich-text fields). */
export function adfToText(node: unknown): string {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  const n = node as { type?: string; text?: string; content?: unknown[]; attrs?: Record<string, unknown> };
  const inner = (sep = '') => (n.content ?? []).map(adfToText).join(sep);
  switch (n.type) {
    case 'text':
      return n.text ?? '';
    case 'hardBreak':
      return '\n';
    case 'mention':
      return String(n.attrs?.text ?? '');
    case 'emoji':
      return String(n.attrs?.text ?? n.attrs?.shortName ?? '');
    case 'inlineCard':
      return String(n.attrs?.url ?? '');
    case 'bulletList':
      return (n.content ?? []).map((li) => `* ${adfToText(li).trim()}`).join('\n') + '\n';
    case 'orderedList':
      return (n.content ?? []).map((li, i) => `${i + 1}. ${adfToText(li).trim()}`).join('\n') + '\n';
    case 'paragraph':
    case 'heading':
    case 'blockquote':
    case 'codeBlock':
      return `${inner()}\n`;
    case 'doc':
      return inner().replace(/\n{3,}/g, '\n\n').trim();
    default:
      return inner();
  }
}

export interface JiraIssue {
  key: string;
  fields: Record<string, any>;
}

/** Field ids that differ per site, found by name. */
export interface JiraCustomFields {
  sprint?: string;
  severity?: string;
  criteria?: string;
  /** Story points: a site can have both "Story Points" and the newer "Story point estimate". */
  points?: string[];
}

const text = (v: unknown): string => {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object' && 'type' in (v as object)) return adfToText(v);
  const o = v as { value?: unknown; name?: unknown };
  return String(o.value ?? o.name ?? '');
};

/** One API issue as the columns a Jira CSV export would have. */
export function issueRecord(issue: JiraIssue, custom: JiraCustomFields): CsvRecord {
  const f = issue.fields ?? {};
  const sprints: { name?: string; state?: string; startDate?: string; endDate?: string }[] = custom.sprint ? (f[custom.sprint] ?? []) : [];
  // The current sprint wins, else the latest; Jira lists them oldest first.
  const sprint = sprints.find((s) => s.state === 'active') ?? sprints.at(-1);
  const points = (custom.points ?? []).map((id) => f[id]).find((v) => typeof v === 'number');
  const columns: Record<string, string[]> = {
    'issue key': [issue.key],
    summary: [text(f.summary)],
    'issue type': [text(f.issuetype)],
    'issue type subtask': [f.issuetype?.subtask ? 'true' : ''],
    status: [text(f.status)],
    'status category': [text(f.status?.statusCategory)],
    priority: [text(f.priority)],
    parent: [f.parent?.key ?? ''],
    'fix versions': (f.fixVersions ?? []).map((v: { name: string }) => v.name),
    sprint: sprint?.name ? [sprint.name] : [],
    // Only the API knows whether a sprint is active, future or closed, and its dates.
    'sprint state': [sprint?.name ? (sprint.state ?? '') : ''],
    'sprint start': [sprint?.name ? (sprint.startDate ?? '') : ''],
    'sprint end': [sprint?.name ? (sprint.endDate ?? '') : ''],
    labels: f.labels ?? [],
    components: (f.components ?? []).map((c: { name: string }) => c.name),
    assignee: [f.assignee?.emailAddress || f.assignee?.displayName || ''],
    reporter: [f.reporter?.emailAddress || f.reporter?.displayName || ''],
    description: [jiraMarkdown(f.description)],
    created: [f.created ?? ''],
    'due date': [f.duedate ?? ''],
    updated: [f.updated ?? ''],
    ...(custom.points?.length ? { 'story points': [points === undefined ? '' : String(points)] } : {}),
    'custom field (severity)': [custom.severity ? text(f[custom.severity]) : ''],
    'custom field (acceptance criteria)': [custom.criteria ? text(f[custom.criteria]) : ''],
  };
  const all = (...names: string[]) =>
    names.flatMap((n) => columns[n.toLowerCase()] ?? []).map((v) => String(v).trim()).filter(Boolean);
  // Every other sprint it has been in, so reports know what was carried over.
  const pastSprints = sprints.flatMap((s) => (s !== sprint && s.name ? [{ name: s.name, state: s.state ?? '', start: s.startDate ?? '', end: s.endDate ?? '' }] : []));
  return { all, get: (...names) => all(...names)[0] ?? '', has: (name) => name.toLowerCase() in columns, pastSprints, extras: jiraExtras(issue.key, f) };
}

type Fetch = typeof fetch;

/** A Jira version, as GET /rest/api/3/project/{key}/versions gives it. */
export interface JiraVersion {
  id: string;
  name: string;
  description?: string;
  archived?: boolean;
  released?: boolean;
  startDate?: string;
  releaseDate?: string;
  /** The driver's account id. */
  driver?: string;
}

/**
 * The Jira project keys a sync reads: from "project = PE" or "project in (PE, POS)" in its JQL,
 * and from the keys of the issues it fetched.
 */
export function jiraProjectKeys(jql: string, issueKeys: string[] = []): string[] {
  const keys = new Set<string>();
  const m = /\bproject\s*(?:=\s*("?)([A-Za-z][A-Za-z0-9_]*)\1|in\s*\(([^)]*)\))/i.exec(jql);
  if (m?.[2]) keys.add(m[2].toUpperCase());
  for (const k of m?.[3]?.split(',') ?? []) {
    const key = k.trim().replace(/^"|"$/g, '');
    if (/^[A-Za-z][A-Za-z0-9_]*$/.test(key)) keys.add(key.toUpperCase());
  }
  for (const k of issueKeys) {
    const p = /^([A-Z][A-Z0-9_]*)-\d+$/.exec(k);
    if (p) keys.add(p[1]);
  }
  return [...keys];
}

export class JiraClient {
  constructor(
    private readonly site: string,
    private readonly email: string,
    private readonly token: string,
    private readonly fetcher: Fetch = fetch,
  ) {}

  /** How long to wait when Jira is rate limiting and doesn't say, in ms; doubles each time. */
  static backoff = 2000;

  private async get(path: string, query: Record<string, string> = {}, body?: unknown, tries = 5): Promise<any> {
    const url = new URL(path, this.site);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    let res: Response;
    try {
      res = await this.fetcher(url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          authorization: `Basic ${Buffer.from(`${this.email}:${this.token}`).toString('base64')}`,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new JiraError(`could not reach ${this.site}`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new JiraError('Jira refused the email and API token; check them, and that this account can see the project', 400);
    }
    if (res.status === 429 && tries > 1) {
      const asked = Number(res.headers.get('retry-after')) * 1000;
      await new Promise((r) => setTimeout(r, Math.min(asked || JiraClient.backoff * 2 ** (5 - tries), 60_000)));
      return this.get(path, query, body, tries - 1);
    }
    if (res.status === 429) throw new JiraError('Jira is rate limiting; try again in a minute', 503);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const why = [...(body.errorMessages ?? []), ...Object.values(body.errors ?? {})].join('; ');
      throw new JiraError(why ? `Jira says: ${why}`.slice(0, 300) : `Jira answered ${res.status}`, res.status === 400 ? 400 : 502);
    }
    return res.json();
  }

  /** Who the token belongs to, to check a connection. */
  async myself(): Promise<{ accountId: string; displayName: string; emailAddress?: string }> {
    return this.get('/rest/api/3/myself');
  }

  /** Ids of the Sprint, Severity and Acceptance Criteria fields on this site. */
  async customFields(): Promise<JiraCustomFields> {
    const fields: { id: string; name: string; schema?: { custom?: string } }[] = await this.get('/rest/api/3/field');
    const byName = (re: RegExp) => fields.find((f) => re.test(f.name))?.id;
    return {
      sprint: fields.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint')?.id ?? byName(/^sprint$/i),
      severity: byName(/^severity$/i),
      criteria: byName(/^acceptance criteria$/i),
      points: fields.filter((f) => /^(story points?|story point estimate)$/i.test(f.name)).map((f) => f.id),
    };
  }

  /** A project's versions (releases), in Jira's own order: oldest first. */
  async versions(projectKey: string): Promise<JiraVersion[]> {
    const list: JiraVersion[] = await this.get(`/rest/api/3/project/${encodeURIComponent(projectKey)}/versions`);
    return Array.isArray(list) ? list : [];
  }

  /** The category (To Do, In Progress, Done) of each status a project uses, by the status's name. */
  async statusCategories(projectKey: string): Promise<Map<string, 'todo' | 'in_progress' | 'done'>> {
    const types: { statuses?: { name?: string; statusCategory?: { key?: string } }[] }[] = await this.get(
      `/rest/api/3/project/${encodeURIComponent(projectKey)}/statuses`,
    );
    const kinds: Record<string, 'todo' | 'in_progress' | 'done'> = { new: 'todo', indeterminate: 'in_progress', done: 'done' };
    const out = new Map<string, 'todo' | 'in_progress' | 'done'>();
    for (const s of (Array.isArray(types) ? types : []).flatMap((t) => t.statuses ?? [])) {
      const kind = kinds[s.statusCategory?.key ?? ''];
      if (s.name && kind) out.set(s.name.trim().replace(/\s+/g, ' ').slice(0, 60), kind);
    }
    return out;
  }

  /** Every page of a createmeta list. */
  private async metaPages<T>(path: string, field: string): Promise<T[]> {
    const out: T[] = [];
    for (;;) {
      const page = await this.get(path, { startAt: String(out.length), maxResults: '200' });
      const items: T[] = Array.isArray(page?.[field]) ? page[field] : [];
      out.push(...items);
      if (!items.length || out.length >= Number(page.total ?? 0)) return out;
    }
  }

  /** The issue types this account can create in a project. */
  async createTypes(projectKey: string): Promise<{ id: string; name: string }[]> {
    return this.metaPages(`/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes`, 'issueTypes');
  }

  /** The fields of one issue type's create screen. Jira doesn't give their order. */
  async createFields(projectKey: string, typeId: string): Promise<JiraFormField[]> {
    return this.metaPages(`/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes/${encodeURIComponent(typeId)}`, 'fields');
  }

  /** A person's name and, when their privacy settings allow, email; null when Jira won't say. */
  async user(accountId: string): Promise<{ displayName?: string; emailAddress?: string } | null> {
    return this.get('/rest/api/3/user', { accountId }).catch(() => null);
  }

  /** About how many issues match JQL, for progress; null when Jira can't say. */
  async count(jql: string): Promise<number | null> {
    try {
      const res = await this.get('/rest/api/3/search/approximate-count', {}, { jql });
      return typeof res.count === 'number' ? res.count : null;
    } catch (err) {
      if (err instanceof JiraError && err.status === 400) throw err; // bad JQL: say so now
      return null;
    }
  }

  /** Issues matching JQL, newest pages first as Jira orders them, up to `limit`. */
  async search(jql: string, limit: number, custom: JiraCustomFields): Promise<{ issues: JiraIssue[]; more: boolean }> {
    const fields = [
      'summary', 'issuetype', 'status', 'priority', 'parent', 'fixVersions', 'labels', 'components', 'assignee', 'reporter', 'description',
      'created', 'updated', 'duedate', 'comment', 'issuelinks', custom.sprint, custom.severity, custom.criteria, ...(custom.points ?? []),
    ].filter(Boolean).join(',');
    const issues: JiraIssue[] = [];
    let token: string | undefined;
    for (;;) {
      const page = await this.get('/rest/api/3/search/jql', {
        jql, fields, maxResults: String(Math.min(100, limit - issues.length)), ...(token ? { nextPageToken: token } : {}),
      });
      const batch: JiraIssue[] = (page.issues ?? []).slice(0, limit - issues.length);
      for (const i of batch) {
        // A search gives only an issue's first comments.
        const c = i.fields?.comment;
        if (c && c.total > (c.comments?.length ?? 0)) i.fields.comment = await this.comments(i.key);
      }
      issues.push(...batch);
      token = page.nextPageToken;
      if (page.isLast || !token || !page.issues?.length) return { issues, more: false };
      if (issues.length >= limit) return { issues, more: true };
    }
  }

  /** Every comment on an issue, oldest first. */
  private async comments(issueKey: string): Promise<{ comments: unknown[]; total: number }> {
    const comments: unknown[] = [];
    for (;;) {
      const page = await this.get(`/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment`, { startAt: String(comments.length), maxResults: '100' });
      comments.push(...(page.comments ?? []));
      if (!page.comments?.length || comments.length >= page.total) return { comments, total: comments.length };
    }
  }

  /** The site's address, such as https://acme.atlassian.net. */
  get address(): string {
    return this.site;
  }

  /** Web links on an issue (Jira's "remote links"), such as the Confluence page with its requirements. */
  async remoteLinks(issueKey: string): Promise<{ url: string; title: string }[]> {
    const list: { object?: { url?: string; title?: string } }[] = await this.get(
      `/rest/api/3/issue/${encodeURIComponent(issueKey)}/remotelink`,
    );
    return (Array.isArray(list) ? list : [])
      .map((l) => ({ url: String(l.object?.url ?? ''), title: String(l.object?.title ?? '') }))
      .filter((l) => /^https?:\/\//.test(l.url));
  }

  /** A Confluence page on the same site, as plain text. The same email and token read it. */
  async confluencePage(id: string): Promise<{ title: string; text: string }> {
    const { title, doc } = await this.confluenceDoc(id);
    return { title, text: adfToText(doc) };
  }

  /** A Confluence page on the same site, as its title and Atlassian document. */
  async confluenceDoc(id: string): Promise<{ title: string; doc: unknown }> {
    if (!/^\d{1,20}$/.test(id)) throw new JiraError('not a Confluence page id', 400);
    const page = await this.get(`/wiki/api/v2/pages/${id}`, { 'body-format': 'atlas_doc_format' });
    const raw = page?.body?.atlas_doc_format?.value;
    let doc: unknown = raw;
    try {
      doc = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      doc = String(raw ?? '');
    }
    return { title: String(page?.title ?? `Page ${id}`), doc };
  }
}

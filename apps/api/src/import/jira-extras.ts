import type pg from 'pg';
import { adfToMarkdown } from '../docs/docs.js';

/** What Jira's API says about an issue that a CSV export doesn't: who people are, comments and links. */
export interface JiraPerson {
  accountId: string;
  name: string;
  /** Only when the person's Jira privacy settings show it. */
  email: string | null;
}

export interface JiraComment {
  id: string;
  parentId: string | null;
  author: JiraPerson | null;
  body: string;
  created: string;
  updated: string | null;
}

export interface JiraLink {
  id: string;
  sourceKey: string;
  targetKey: string;
  type: 'blocks' | 'relates' | 'duplicates' | 'causes' | 'clones';
}

export interface JiraExtras {
  assignee: JiraPerson | null;
  reporter: JiraPerson | null;
  /** Undefined when they could not all be read, so nothing is taken away for it. */
  comments?: JiraComment[];
  /** Comments only some people may see in Jira. They stay there. */
  restricted: number;
  links?: JiraLink[];
}

/** Rich text from Jira as Markdown. A file isn't copied, so its name stands where it was. */
export function jiraMarkdown(doc: unknown): string {
  return adfToMarkdown(doc, { media: (a) => `*(${String(a.alt || 'file')}, in Jira)*` }).trim();
}

const person = (p: any): JiraPerson | null => {
  const name = String(p?.displayName ?? '').trim();
  if (!name && !p?.emailAddress) return null;
  return {
    accountId: String(p.accountId ?? ''), name: (name || p.emailAddress).slice(0, 200),
    email: p.emailAddress ? String(p.emailAddress).trim().toLowerCase() : null,
  };
};

const LINKS: Record<string, JiraLink['type']> = {
  blocks: 'blocks', duplicate: 'duplicates', duplicates: 'duplicates', cloners: 'clones', clones: 'clones', causes: 'causes', 'problem/incident': 'causes',
};

const iso = (v: unknown): string | null => {
  const d = new Date(String(v ?? '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** Reads people, comments and links from an API issue's fields. */
export function jiraExtras(key: string, f: Record<string, any>): JiraExtras {
  const all: any[] | undefined = Array.isArray(f.comment?.comments) ? f.comment.comments : undefined;
  const whole = all && all.length >= Number(f.comment.total ?? all.length);
  const open = (all ?? []).filter((c) => !c.visibility);
  return {
    assignee: person(f.assignee),
    reporter: person(f.reporter),
    restricted: (all ?? []).length - open.length,
    comments: whole
      ? open.map((c) => ({
          id: String(c.id), parentId: c.parentId == null ? null : String(c.parentId), author: person(c.author),
          body: jiraMarkdown(c.body) || '*(empty)*', created: iso(c.created) ?? new Date(0).toISOString(), updated: iso(c.updated),
        }))
      : undefined,
    links: Array.isArray(f.issuelinks)
      ? f.issuelinks.flatMap((l: any) => {
          const type = LINKS[String(l.type?.name ?? '').trim().toLowerCase()] ?? 'relates';
          const [sourceKey, targetKey] = l.outwardIssue?.key ? [key, l.outwardIssue.key] : [l.inwardIssue?.key, key];
          return sourceKey && targetKey && sourceKey !== targetKey ? [{ id: String(l.id), sourceKey, targetKey, type }] : [];
        })
      : undefined,
  };
}

const NO_EMAIL = 'no-email.invalid';

/**
 * Finds the member behind each Jira person. Someone who isn't a member is added as a removed one:
 * their name stays on their tickets, but they can't sign in, be picked for new work or be notified.
 * Adding them as a member later, by the same email, gives them those tickets.
 */
export async function jiraPeople(tx: pg.PoolClient, workspaceId: string, people: JiraPerson[]) {
  const { rows: members } = await tx.query(
    `SELECT u.id, lower(a.email) AS email, lower(u.name) AS name FROM users u JOIN accounts a ON a.id = u.account_id
     WHERE u.workspace_id = $1 ORDER BY u.deactivated_at IS NOT NULL, u.created_at`,
    [workspaceId],
  );
  const added: string[] = [];
  const ids = new Map<string, string>();
  const stand = (p: JiraPerson) => `jira-${p.accountId.toLowerCase().replace(/[^a-z0-9]+/g, '-')}@${NO_EMAIL}`;
  const keyOf = (p: JiraPerson) => p.accountId || p.email || p.name;
  for (const p of people) {
    if (ids.has(keyOf(p))) continue;
    const email = p.email ?? (p.accountId ? stand(p) : null);
    // By email first. Two people can share a name, so a name only counts when the email is hidden.
    let id = members.find((m) => m.email === email || (p.accountId && m.email === stand(p)))?.id
      ?? (p.email ? undefined : members.find((m) => m.name === p.name.toLowerCase())?.id);
    if (!id && email) {
      await tx.query('INSERT INTO accounts (email, name) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING', [email, p.name]);
      const { rows } = await tx.query(
        `INSERT INTO users (workspace_id, account_id, email, name, role, deactivated_at)
         SELECT $1, a.id, a.email, $3, 'member', now() FROM accounts a WHERE a.email = $2 RETURNING id`,
        [workspaceId, email, p.name],
      );
      id = rows[0].id as string;
      members.push({ id, email, name: p.name.toLowerCase() });
      added.push(p.name);
    }
    if (id) ids.set(keyOf(p), id);
  }
  return { added, idOf: (p: JiraPerson | null | undefined) => (p ? (ids.get(keyOf(p)) ?? null) : null) };
}

/** Makes the comments copied from Jira match Jira's. Comments written in Trace are left alone. */
export async function saveJiraComments(
  tx: pg.PoolClient, itemId: string, comments: JiraComment[], idOf: (p: JiraPerson | null) => string | null,
) {
  const { rows: had } = await tx.query('SELECT external_id FROM item_comments WHERE work_item_id = $1 AND external_id IS NOT NULL LIMIT 1', [itemId]);
  if (!comments.length && !had[0]) return;
  const ids = new Map<string, string>();
  const keep = new Set(comments.map((c) => c.id));
  // A reply comes after what it answers. Trace nests one level, so a reply to a reply goes under the first.
  const roots = new Map(comments.map((c) => [c.id, c.parentId && keep.has(c.parentId) ? c.parentId : null]));
  const rootOf = (id: string) => {
    let at = id;
    for (let i = 0; i < comments.length && roots.get(at); i++) at = roots.get(at)!;
    return at === id ? null : at;
  };
  for (const c of [...comments].sort((a, b) => Number(rootOf(a.id) !== null) - Number(rootOf(b.id) !== null))) {
    const root = rootOf(c.id);
    const edited = c.updated && c.updated > c.created ? c.updated : null;
    const { rows } = await tx.query(
      `INSERT INTO item_comments (work_item_id, parent_id, author_id, actor, body, created_at, edited_at, external_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (work_item_id, external_id) WHERE external_id IS NOT NULL
         DO UPDATE SET body = EXCLUDED.body, edited_at = EXCLUDED.edited_at, author_id = EXCLUDED.author_id, deleted_at = NULL
       RETURNING id`,
      [itemId, root ? (ids.get(root) ?? null) : null, idOf(c.author), c.author?.name ?? 'Jira', c.body, c.created, edited, c.id],
    );
    ids.set(c.id, rows[0].id);
  }
  // Gone from Jira: gone here too, or a gap when someone replied to it.
  await tx.query(
    `UPDATE item_comments c SET body = '', deleted_at = now()
     WHERE c.work_item_id = $1 AND c.external_id IS NOT NULL AND c.external_id <> ALL($2::text[]) AND c.deleted_at IS NULL`,
    [itemId, [...keep]],
  );
  await tx.query(
    `DELETE FROM item_comments c WHERE c.work_item_id = $1 AND c.external_id IS NOT NULL AND c.external_id <> ALL($2::text[])
       AND NOT EXISTS (SELECT 1 FROM item_comments r WHERE r.parent_id = c.id)`,
    [itemId, [...keep]],
  );
}

/** Notes the links of these issues as Jira has them now, and makes those whose two tickets are both here. */
export async function saveJiraLinks(tx: pg.PoolClient, projectId: string, issues: { key: string; links: JiraLink[] }[], actor: string) {
  if (issues.length) {
    const links = issues.flatMap((i) => i.links);
    // No longer in Jira.
    const { rows: gone } = await tx.query(
      `DELETE FROM jira_links WHERE project_id = $1 AND (source_key = ANY($2::text[]) OR target_key = ANY($2::text[]))
         AND external_id <> ALL($3::text[]) RETURNING link_id`,
      [projectId, issues.map((i) => i.key), links.map((l) => l.id)],
    );
    await tx.query('DELETE FROM work_item_links WHERE id = ANY($1::uuid[])', [gone.flatMap((g) => (g.link_id ? [g.link_id] : []))]);
    const once = [...new Map(links.map((l) => [l.id, l])).values()];
    await tx.query(
      `INSERT INTO jira_links (project_id, external_id, source_key, target_key, link_type)
       SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) ON CONFLICT DO NOTHING`,
      [projectId, once.map((l) => l.id), once.map((l) => l.sourceKey), once.map((l) => l.targetKey), once.map((l) => l.type)],
    );
  }
  await tx.query(
    `WITH ready AS (
       SELECT l.external_id, s.entity_id AS source_id, t.entity_id AS target_id, l.link_type
       FROM jira_links l
       JOIN external_refs s ON s.project_id = l.project_id AND s.source = 'jira' AND s.external_key = l.source_key AND s.entity_type = 'work_item'
       JOIN external_refs t ON t.project_id = l.project_id AND t.source = 'jira' AND t.external_key = l.target_key AND t.entity_type = 'work_item'
       WHERE l.project_id = $1 AND NOT l.applied AND s.entity_id <> t.entity_id
     ), made AS (
       INSERT INTO work_item_links (source_id, target_id, link_type, created_by)
       SELECT DISTINCT source_id, target_id, link_type, $2 FROM ready
       ON CONFLICT DO NOTHING RETURNING id, source_id, target_id, link_type
     )
     UPDATE jira_links l SET applied = true, link_id = m.id
     FROM ready r LEFT JOIN made m ON m.source_id = r.source_id AND m.target_id = r.target_id AND m.link_type = r.link_type
     WHERE l.project_id = $1 AND l.external_id = r.external_id`,
    [projectId, actor],
  );
}

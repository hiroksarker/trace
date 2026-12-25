import { Injectable } from '@nestjs/common';
import { recordHistory } from '../common/history.js';
import { DbService } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import type { Link } from './github.js';

interface Target {
  id: string;
  project_id: string;
  key: string;
  ref: string;
}

/**
 * Puts GitHub links on the items they name. A name is a Jira key first (PE-2048 finds the item
 * imported from it, whatever number it got here), then an item's own ref in Trace.
 */
@Injectable()
export class LinkerService {
  constructor(private readonly db: DbService, private readonly events: EventsService) {}

  async resolve(workspaceId: string, ref: string): Promise<Target | null> {
    const { rows: fromJira } = await this.db.query(
      `SELECT w.id, w.project_id, p.key, p.key || '-' || w.number AS ref FROM external_refs e
       JOIN projects p ON p.id = e.project_id JOIN work_items w ON w.id = e.entity_id
       WHERE p.workspace_id = $1 AND e.source = 'jira' AND e.entity_type = 'work_item' AND e.external_key = $2
       ORDER BY e.imported_at DESC LIMIT 1`,
      [workspaceId, ref],
    );
    if (fromJira[0]) return fromJira[0];
    const cut = ref.lastIndexOf('-');
    const { rows } = await this.db.query(
      `SELECT w.id, w.project_id, p.key, p.key || '-' || w.number AS ref FROM work_items w JOIN projects p ON p.id = w.project_id
       WHERE p.workspace_id = $1 AND p.key = $2 AND w.number = $3`,
      [workspaceId, ref.slice(0, cut), Number(ref.slice(cut + 1))],
    );
    return rows[0] ?? null;
  }

  /**
   * Adds or updates each link. (A Jira key imported into two projects goes to the newer import.) Live deliveries also write the item's history and publish an event;
   * `quiet` (past work brought in later) only adds the links, so history isn't filled with old news.
   */
  async apply(workspaceId: string, links: Link[], opts: { quiet?: boolean } = {}): Promise<{ linked: number; added: number; shas: Set<string>; items: Set<string> }> {
    const seen = new Set<string>();
    const cache = new Map<string, Target | null>();
    const shas = new Set<string>();
    const items = new Set<string>();
    let linked = 0;
    let added = 0;
    for (const link of links) {
      if (!cache.has(link.ref)) cache.set(link.ref, await this.resolve(workspaceId, link.ref));
      const item = cache.get(link.ref);
      if (!item) continue; // mentions like UTF-8 or a key from another tool
      const once = `${item.id} ${link.kind} ${link.externalId}`;
      if (seen.has(once)) continue;
      seen.add(once);
      const { rows: before } = await this.db.query(
        'SELECT state FROM item_links WHERE work_item_id = $1 AND kind = $2 AND external_id = $3',
        [item.id, link.kind, link.externalId],
      );
      await this.db.query(
        `INSERT INTO item_links (work_item_id, kind, external_id, url, title, state, author, repo)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (work_item_id, kind, external_id) DO UPDATE
           SET title = EXCLUDED.title, url = EXCLUDED.url, author = EXCLUDED.author, updated_at = now(),
               state = EXCLUDED.state`,
        [item.id, link.kind, link.externalId, link.url, link.title, link.state, link.author, link.repo],
      );
      linked++;
      if (!before[0]) added++;
      items.add(item.ref);
      if (link.kind === 'commit') shas.add(link.externalId.toLowerCase());
      if (opts.quiet) continue;
      // History records what changed: a new link, or a pull request moving to open, merged or closed.
      // Builds and deployments change on every run, so they only update the Development panel.
      if (before[0]?.state === link.state || link.kind === 'build' || link.kind === 'deployment') continue;
      if (link.kind === 'branch' && before[0]) continue;
      const action = before[0] ? `pull_request_${link.state}` : `${link.kind}_linked`;
      await recordHistory(this.db, {
        projectId: item.project_id, entityType: 'work_item', entityId: item.id,
        actor: link.author ? `github:${link.author}` : 'github', action,
        changes: { url: link.url, title: link.title, state: link.state },
      });
      this.events.publish({
        type: 'work_item.linked', workspaceId, projectKey: item.key, ref: item.ref, entityId: item.id,
        actor: link.author ? `github:${link.author}` : 'github', data: { kind: link.kind, url: link.url, state: link.state },
      });
    }
    return { linked, added, shas, items };
  }
}

import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { projectByKey, type ProjectRow } from '../projects/projects.service.js';

export interface Component {
  id: string;
  name: string;
  description: string;
  lead_id: string | null;
  lead_name: string | null;
  /** Work items in this component. */
  items: number;
  /** Of those, the ones not in the Done stage. */
  open: number;
}

export const MAX_COMPONENTS = 200;
/** Components one item can be in. */
export const MAX_ITEM_COMPONENTS = 10;

/** "  Menu   2.0 " -> "Menu 2.0". */
export function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/**
 * The project's components named in `wanted` (by name, any case, or id), in that order and
 * without repeats, or a 400 that lists the ones it has.
 */
export async function componentsFor(
  db: Queryable, projectId: string, wanted: string[],
): Promise<{ id: string; name: string; lead_id: string | null }[]> {
  if (!wanted.length) return [];
  const { rows } = await db.query(
    'SELECT id, name, lead_id FROM components WHERE project_id = $1 ORDER BY lower(name)', [projectId],
  );
  const found: { id: string; name: string; lead_id: string | null }[] = [];
  const missing: string[] = [];
  for (const w of wanted) {
    const key = cleanName(w).toLowerCase();
    if (!key) continue;
    const c = rows.find((r) => r.id === w || r.name.toLowerCase() === key);
    if (!c) missing.push(cleanName(w));
    else if (!found.includes(c)) found.push(c);
  }
  if (missing.length) {
    const have = rows.length ? `use one of: ${rows.map((r) => r.name).join(', ')}` : 'it has none yet; add them in project settings';
    throw new BadRequestException(`${missing.map((m) => `"${m}"`).join(', ')} ${missing.length > 1 ? 'are not components' : 'is not a component'} in this project; ${have}`);
  }
  if (found.length > MAX_ITEM_COMPONENTS) throw new BadRequestException(`an item can be in at most ${MAX_ITEM_COMPONENTS} components`);
  return found;
}

/** The component names of an item, A to Z. */
export async function itemComponents(db: Queryable, itemId: string): Promise<string[]> {
  const { rows } = await db.query(
    `SELECT c.name FROM work_item_components wc JOIN components c ON c.id = wc.component_id
     WHERE wc.work_item_id = $1 ORDER BY lower(c.name)`,
    [itemId],
  );
  return rows.map((r) => r.name);
}

/** Puts an item in exactly these components. */
export async function setItemComponents(db: Queryable, itemId: string, componentIds: string[]) {
  await db.query('DELETE FROM work_item_components WHERE work_item_id = $1 AND NOT (component_id = ANY($2::uuid[]))', [itemId, componentIds]);
  await db.query(
    `INSERT INTO work_item_components (work_item_id, component_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
    [itemId, componentIds],
  );
}

/** A project's components: the parts of the product its work is split into. */
@Injectable()
export class ComponentsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: RequestContext, key: string): Promise<Component[]> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    return this.all(this.db, project.id);
  }

  private async all(db: Queryable, projectId: string, id?: string): Promise<Component[]> {
    const { rows } = await db.query(
      `SELECT c.id, c.name, c.description, c.lead_id, u.name AS lead_name,
         count(w.id)::int AS items, count(w.id) FILTER (WHERE w.status <> 'done')::int AS open
       FROM components c
       LEFT JOIN users u ON u.id = c.lead_id
       LEFT JOIN work_item_components wc ON wc.component_id = c.id
       LEFT JOIN work_items w ON w.id = wc.work_item_id
       WHERE c.project_id = $1 ${id ? 'AND c.id = $2' : ''}
       GROUP BY c.id, u.name ORDER BY lower(c.name)`,
      id ? [projectId, id] : [projectId],
    );
    return rows;
  }

  private async one(db: Queryable, project: ProjectRow, id: string): Promise<Component> {
    const [c] = /^[0-9a-f-]{36}$/i.test(id) ? await this.all(db, project.id, id) : [];
    if (!c) throw new NotFoundException(`component ${id} is not in ${project.key}`);
    return c;
  }

  private async assertLead(db: Queryable, project: ProjectRow, leadId: string | null | undefined) {
    if (!leadId) return;
    const { rowCount } = await db.query('SELECT 1 FROM users WHERE id = $1 AND workspace_id = $2', [leadId, project.workspace_id]);
    if (!rowCount) throw new BadRequestException(`${leadId} is not a member of this workspace`);
  }

  async create(ctx: RequestContext, key: string, dto: { name: string; description?: string; leadId?: string | null }) {
    const name = cleanName(dto.name);
    if (!name) throw new BadRequestException('a component needs a name');
    return this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      await this.assertLead(tx, project, dto.leadId);
      const { rows: count } = await tx.query('SELECT count(*)::int AS n FROM components WHERE project_id = $1', [project.id]);
      if (count[0].n >= MAX_COMPONENTS) throw new BadRequestException(`a project has at most ${MAX_COMPONENTS} components`);
      const { rows } = await tx.query(
        `INSERT INTO components (project_id, name, description, lead_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING RETURNING id`,
        [project.id, name, dto.description?.trim() ?? '', dto.leadId ?? null],
      );
      if (!rows[0]) throw new ConflictException(`${project.key} already has a component named "${name}"`);
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'component.created', target: `${project.key}/${name}`,
        details: { lead: dto.leadId ?? null },
      }, tx);
      return this.one(tx, project, rows[0].id);
    });
  }

  async update(ctx: RequestContext, key: string, id: string, dto: { name?: string; description?: string; leadId?: string | null }) {
    return this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const before = await this.one(tx, project, id);
      await this.assertLead(tx, project, dto.leadId);
      const name = dto.name === undefined ? before.name : cleanName(dto.name);
      if (!name) throw new BadRequestException('a component needs a name');
      const { rows: clash } = await tx.query(
        'SELECT 1 FROM components WHERE project_id = $1 AND lower(btrim(name)) = lower($2) AND id <> $3', [project.id, name, id],
      );
      if (clash[0]) throw new ConflictException(`${project.key} already has a component named "${name}"`);
      await tx.query('UPDATE components SET name = $2, description = $3, lead_id = $4 WHERE id = $1', [
        id, name, dto.description === undefined ? before.description : dto.description.trim(),
        dto.leadId === undefined ? before.lead_id : dto.leadId,
      ]);
      const after = await this.one(tx, project, id);
      const changed = (['name', 'description', 'lead_id'] as const).filter((k) => before[k] !== after[k]);
      if (changed.length) {
        await this.audit.record({
          workspaceId: ctx.workspaceId, action: 'component.changed', target: `${project.key}/${after.name}`,
          details: Object.fromEntries(changed.map((k) => [k, { from: before[k], to: after[k] }])),
        }, tx);
      }
      return after;
    });
  }

  /**
   * Removes a component. Its items move to `moveTo` (another component, by id or name)
   * when given; otherwise they just leave it.
   */
  async remove(ctx: RequestContext, key: string, id: string, moveTo?: string) {
    return this.db.tx(async (tx) => {
      const project = await projectByKey(tx, ctx.workspaceId, key);
      const gone = await this.one(tx, project, id);
      let target: string | null = null;
      if (moveTo) {
        const [to] = await componentsFor(tx, project.id, [moveTo]);
        if (to.id === gone.id) throw new BadRequestException('move the items to a different component');
        target = to.name;
        await tx.query(
          `INSERT INTO work_item_components (work_item_id, component_id)
           SELECT work_item_id, $2 FROM work_item_components WHERE component_id = $1 ON CONFLICT DO NOTHING`,
          [gone.id, to.id],
        );
      }
      await tx.query('DELETE FROM components WHERE id = $1', [gone.id]);
      await this.audit.record({
        workspaceId: ctx.workspaceId, action: 'component.removed', target: `${project.key}/${gone.name}`,
        details: { items: gone.items, movedTo: target },
      }, tx);
      return { removed: gone.name, items: gone.items, movedTo: target };
    });
  }
}

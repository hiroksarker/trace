import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { allFeatures } from '../core/engine.js';
import { isOn } from '../core/feature.guard.js';
import { DbService } from '../db/db.service.js';

export interface FeatureSwitch {
  id: string;
  name: string;
  about: string;
  on: boolean;
  /** Who last switched it, and when. Null while nobody has. */
  changedBy: string | null;
  changedAt: string | null;
}

@Injectable()
export class FeaturesService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  /** The features a workspace can switch, and whether each is on. */
  async list(ctx: RequestContext): Promise<FeatureSwitch[]> {
    const { rows } = await this.db.query('SELECT feature, is_on, changed_by, changed_at FROM workspace_features WHERE workspace_id = $1', [ctx.workspaceId]);
    const chosen = new Map(rows.map((r) => [r.feature, r]));
    return allFeatures().filter((f) => f.optional)
      .map((f) => {
        const row = chosen.get(f.id);
        return { id: f.id, name: f.optional!.name, about: f.optional!.about, on: isOn(f, row?.is_on), changedBy: row?.changed_by ?? null, changedAt: row?.changed_at ?? null };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async set(ctx: RequestContext, id: string, on: boolean): Promise<FeatureSwitch[]> {
    if (!allFeatures().some((f) => f.id === id && f.optional)) throw new NotFoundException(`there is no feature "${id}" to turn on or off`);
    await this.db.tx(async (tx) => {
      await tx.query(
        `INSERT INTO workspace_features (workspace_id, feature, is_on, changed_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (workspace_id, feature) DO UPDATE SET is_on = $3, changed_by = $4, changed_at = now()`,
        [ctx.workspaceId, id, on, ctx.actor],
      );
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'feature.changed', target: id, details: { on } }, tx);
    });
    return this.list(ctx);
  }
}

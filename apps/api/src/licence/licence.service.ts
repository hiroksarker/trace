import { BadRequestException, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { allFeatures } from '../core/engine.js';
import { type Licence, type Plan, planOf, readLicence, sells, signingKeys } from '../core/licence.js';
import { DbService } from '../db/db.service.js';

export interface LicenceState extends Plan {
  /** What to send when buying: a key opens this workspace only. */
  workspaceId: string;
  /** The names of the paid features. */
  features: string[];
  /** Where to buy a licence: a web page or a mailto: address, if the server names one. */
  buyAt: string | null;
}

@Injectable()
export class LicenceService implements OnModuleInit {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  /** Says at start whether this Trace sells licences, and refuses to start on a key it can't read. */
  onModuleInit() {
    if (sells()) new Logger('Licence').log(`Paid features need a licence after the free month (${signingKeys().length} signing key${signingKeys().length === 1 ? '' : 's'})`);
  }

  async get(ctx: RequestContext): Promise<LicenceState> {
    const plan = await planOf(this.db, ctx.workspaceId);
    return { ...plan, workspaceId: ctx.workspaceId, features: allFeatures().filter((f) => f.optional?.paid).map((f) => f.optional!.name).sort(), buyAt: process.env.TRACE_LICENCE_BUY_AT || null };
  }

  async set(ctx: RequestContext, key: string): Promise<LicenceState> {
    if (!sells()) throw new BadRequestException('this Trace has no paid features, so it needs no licence');
    let licence: Licence;
    try {
      licence = readLicence(key, ctx.workspaceId);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    const now = await planOf(this.db, ctx.workspaceId);
    if (now.licenceUntil && new Date(licence.until) < now.licenceUntil) {
      throw new BadRequestException(`this workspace already has a licence that lasts longer, until ${now.licenceUntil.toISOString().slice(0, 10)}`);
    }
    await this.db.tx(async (tx) => {
      await tx.query('UPDATE workspaces SET licence = $2, licence_until = $3 WHERE id = $1', [ctx.workspaceId, key.replace(/\s+/g, ''), licence.until]);
      await this.audit.record({ workspaceId: ctx.workspaceId, action: 'licence.added', target: licence.holder, details: { until: licence.until } }, tx);
    });
    return this.get(ctx);
  }
}

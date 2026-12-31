import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthedRequest } from '../auth/auth.guard.js';
import { DbService } from '../db/db.service.js';
import { featureOf } from './engine.js';
import type { Feature } from './define.js';
import { planOf } from './licence.js';

/** Whether a feature is on, given what the workspace's admins chose, if they did. */
export const isOn = (feature: Feature, chosen: boolean | undefined): boolean =>
  !feature.optional || (chosen ?? !feature.optional.startsOff);

/** Global guard, after AuthGuard: refuses the routes of a feature the workspace has switched off, or has to pay for. */
@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(private readonly db: DbService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const feature = featureOf(context.getClass());
    if (!feature?.optional) return true;
    const workspaceId = context.switchToHttp().getRequest<AuthedRequest>().auth?.membership?.workspaceId;
    if (!workspaceId) return true;
    const { rows } = await this.db.query<{ is_on: boolean }>(
      'SELECT is_on FROM workspace_features WHERE workspace_id = $1 AND feature = $2',
      [workspaceId, feature.id],
    );
    if (!isOn(feature, rows[0]?.is_on)) {
      throw new ForbiddenException(`${feature.optional.name} is turned off in this workspace. An admin can turn it on under Settings, Features.`);
    }
    if (feature.optional.paid && !(await planOf(this.db, workspaceId)).open) {
      throw new ForbiddenException(`${feature.optional.name} is a paid feature and this workspace's free month has ended. An admin can add a licence under Settings, Features. Nothing was deleted.`);
    }
    return true;
  }
}

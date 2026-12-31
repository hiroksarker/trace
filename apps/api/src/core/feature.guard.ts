import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import type { AuthedRequest } from '../auth/auth.guard.js';
import { DbService } from '../db/db.service.js';
import { allFeatures, featureOf } from './engine.js';
import type { Feature } from './define.js';
import { planOf } from './licence.js';

/** Whether a feature is on, given what the workspace's admins chose, if they did. */
export const isOn = (feature: Feature, chosen: boolean | undefined): boolean =>
  !feature.optional || (chosen ?? !feature.optional.startsOff);

const PAID_WITH = 'trace:paid-with';
/** For a route in a free feature that only serves a paid one's pages: it locks with that one. */
export const PaidWith = (feature: string) => SetMetadata(PAID_WITH, feature);

/** Global guard, after AuthGuard: refuses the routes of a feature the workspace has switched off, or has to pay for. */
@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(private readonly db: DbService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const feature = featureOf(context.getClass());
    const paidWith = Reflect.getMetadata(PAID_WITH, context.getHandler()) as string | undefined;
    const paid = paidWith ? allFeatures().find((f) => f.id === paidWith) : feature?.optional?.paid ? feature : undefined;
    if (!feature?.optional && !paid) return true;
    const workspaceId = context.switchToHttp().getRequest<AuthedRequest>().auth?.membership?.workspaceId;
    if (!workspaceId) return true;
    if (feature?.optional) {
      const { rows } = await this.db.query<{ is_on: boolean }>(
        'SELECT is_on FROM workspace_features WHERE workspace_id = $1 AND feature = $2',
        [workspaceId, feature.id],
      );
      if (!isOn(feature, rows[0]?.is_on)) {
        throw new ForbiddenException(`${feature.optional.name} is turned off in this workspace. An admin can turn it on under Settings, Features.`);
      }
    }
    if (paid && !(await planOf(this.db, workspaceId)).open) {
      throw new ForbiddenException(`${paid.optional!.name} is a paid feature and this workspace's free month or licence has ended. An admin can add a licence under Settings, Features. Nothing was deleted.`);
    }
    return true;
  }
}

import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthedRequest } from './auth.guard.js';
import { peopleOnlyKey } from './auth.guard.js';

/**
 * Global guard, after AuthGuard: refuses an agent token on a route marked @PeopleOnly(). An agent
 * token carries the full workspace role of whoever made it, so role checks alone would let an
 * owner's or admin's agent do things that are meant for a signed-in person, such as inviting a new
 * human admin or approving a test case. Session and personal tokens are a person acting as
 * themselves, so they pass; the route's own role and permission checks still apply to them.
 */
@Injectable()
export class PeopleOnlyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const peopleOnly = this.reflector.getAllAndOverride<boolean>(peopleOnlyKey, [context.getHandler(), context.getClass()]);
    if (!peopleOnly) return true;
    const principal = context.switchToHttp().getRequest<AuthedRequest>().auth?.principal;
    if (principal?.kind === 'agent') {
      throw new ForbiddenException('an agent token cannot do this; it is meant for a signed-in person. Do it yourself, or ask one.');
    }
    return true;
  }
}

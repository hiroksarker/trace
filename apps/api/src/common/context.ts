import { BadRequestException, createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { AuthedRequest, Principal, Role } from '../auth/auth.guard.js';

/** The caller inside one workspace, for routes that work on workspace data. */
export interface RequestContext {
  workspaceId: string;
  /** The caller's row in `users` (their membership), used for assignees and notifications. */
  userId: string;
  role: Role;
  /** Who made the change: an email, or `agent:<name>` for agent tokens. */
  actor: string;
}

/** Workspace context. Throws 400 when the request names no workspace. */
export const Ctx = createParamDecorator((_: unknown, ctx: ExecutionContext): RequestContext => {
  const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
  if (!auth?.membership) throw new BadRequestException('send the x-trace-workspace header');
  return {
    workspaceId: auth.membership.workspaceId,
    userId: auth.membership.userId,
    role: auth.membership.role,
    actor: auth.principal.actor,
  };
});

/** The signed-in account, for routes outside any one workspace. */
export const Me = createParamDecorator((_: unknown, ctx: ExecutionContext): Principal => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().auth!.principal;
});

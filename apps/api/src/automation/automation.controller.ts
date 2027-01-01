import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { MinRole, PeopleOnly } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { AutomationService } from './automation.service.js';

/**
 * Automation rules. Bodies are checked with the zod schema in rules.ts, so the
 * routes take plain objects; anyone in the workspace can read rules, admins change them.
 */
@Controller('automation')
export class AutomationController {
  constructor(private readonly automation: AutomationService) {}

  /** Ready-made rules and the {{variables}} messages and titles can use. */
  @Get('library')
  library() {
    return this.automation.library();
  }

  @Get('rules')
  list(@Ctx() ctx: RequestContext) {
    return this.automation.list(ctx);
  }

  @Get('rules/:id')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.automation.get(ctx, id);
  }

  @PeopleOnly() @Post('rules')
  @MinRole('admin')
  create(@Ctx() ctx: RequestContext, @Body() body: Record<string, unknown>) {
    return this.automation.create(ctx, body);
  }

  @PeopleOnly() @Patch('rules/:id')
  @MinRole('admin')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>) {
    return this.automation.update(ctx, id, body ?? {});
  }

  @PeopleOnly() @Delete('rules/:id')
  @MinRole('admin')
  remove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.automation.remove(ctx, id);
  }

  @Get('rules/:id/runs')
  runs(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('limit') limit?: string) {
    return this.automation.runs(ctx, id, limit ? Number(limit) || 50 : 50);
  }

  /** Runs a rule now: a schedule checks its query; an item rule needs `{"ref": "WEB-12"}`. */
  @PeopleOnly() @Post('rules/:id/run')
  @MinRole('admin')
  run(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: { ref?: unknown }) {
    return this.automation.runNow(ctx, id, typeof body?.ref === 'string' ? body.ref : undefined);
  }
}

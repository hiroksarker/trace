import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { ChangePlanTestDto, CodeMapDto, RunPlanDto } from './code-plan.dto.js';
import { CodePlanService } from './code-plan.service.js';

@Controller()
export class CodePlanController {
  constructor(private readonly plans: CodePlanService) {}

  /** The test plan of a git project: its pages as the code has them, and the tests by use case. Null when nobody asked for one. */
  @Get('projects/:key/code-projects/:id/plan')
  plan(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.plans.plan(ctx, key, id);
  }

  /** Has the runner read the code and makes the plan, or brings it up to date. Tests a person changed stay as they are. */
  @Perm('manage_runs')
  @Post('projects/:key/code-projects/:id/plan')
  make(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.plans.make(ctx, key, id);
  }

  /** Changes the title, goal, use case or steps of a planned test, or leaves it out. */
  @Perm('manage_tests')
  @Patch('projects/:key/code-projects/:id/plan/tests/:testId')
  change(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Param('testId', ParseUUIDPipe) testId: string, @Body() dto: ChangePlanTestDto) {
    return this.plans.change(ctx, key, id, testId, dto);
  }

  /** Runs planned tests in a browser. Each gets a test case the first time. */
  @Perm('manage_runs')
  @Post('projects/:key/code-projects/:id/plan/run')
  run(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RunPlanDto) {
    return this.plans.run(ctx, key, id, dto);
  }

  /** What a runner read in the code of a project. */
  @Post('runner/code/:id/plan')
  read(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CodeMapDto) {
    return this.plans.read(ctx, id, dto);
  }
}

import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { AddCodeProjectsDto, ClaimCodeDto, CodeListingDto, CodeStepsDto, RunCodeTestsDto, RunnerProjectsDto } from './code-tests.dto.js';
import { CodeTestsService } from './code-tests.service.js';

@Controller()
export class CodeTestsController {
  constructor(private readonly code: CodeTestsService) {}

  /** The git projects whose tests run here, and the ones on your own computer that you can add. */
  @Get('projects/:key/code-projects')
  projects(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.code.projects(ctx, key);
  }

  /** Adds git projects that your runner has. It then reads their tests. */
  @Perm('manage_runs')
  @Post('projects/:key/code-projects')
  add(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: AddCodeProjectsDto) {
    return this.code.add(ctx, key, dto.projects);
  }

  @Perm('manage_runs')
  @Post('projects/:key/code-projects/:id/read')
  readAgain(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.code.readAgain(ctx, key, id);
  }

  /** Takes a git project out. Its test cases and results stay. */
  @Perm('manage_runs')
  @Delete('projects/:key/code-projects/:id')
  remove(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.code.remove(ctx, key, id);
  }

  /** The tests in the code, with their last results. */
  @Get('projects/:key/code-tests')
  tests(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.code.tests(ctx, key);
  }

  /** Runs tests of one or more git projects, in one run. */
  @Perm('manage_runs')
  @Post('projects/:key/code-runs')
  run(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: RunCodeTestsDto) {
    return this.code.start(ctx, key, dto.ids, dto.name);
  }

  /** The git projects a runner has on its computer. */
  @Post('runner/code/projects')
  found(@Ctx() ctx: RequestContext, @Body() dto: RunnerProjectsDto) {
    return this.code.found(ctx, dto);
  }

  @Post('runner/code/claim')
  claim(@Ctx() ctx: RequestContext, @Body() dto: ClaimCodeDto) {
    return this.code.claim(ctx, dto.runner, dto.session, dto.plans);
  }

  @Post('runner/code/alive')
  alive(@Ctx() ctx: RequestContext, @Body() dto: ClaimCodeDto) {
    return this.code.alive(ctx, dto.runner, dto.session);
  }

  @Post('runner/code/:id/tests')
  listing(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CodeListingDto) {
    return this.code.listing(ctx, id, dto);
  }

  /** A test in the code begins, or begins again after it failed. */
  @Post('runner/jobs/:id/start')
  begin(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.code.begin(ctx, id);
  }

  @Post('runner/jobs/:id/steps')
  steps(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CodeStepsDto) {
    return this.code.steps(ctx, id, dto);
  }
}

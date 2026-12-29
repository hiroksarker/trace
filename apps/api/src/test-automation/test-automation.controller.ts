import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { ClaimExplorationDto, DecideDraftsDto, ExplorationResultDto, ExploreDto, RunSuiteDto, ScheduleDto, SuiteDto } from './dto.js';
import { ExploreService } from './explore.service.js';
import { SuitesService } from './suites.service.js';

@Controller()
export class TestAutomationController {
  constructor(
    private readonly suites: SuitesService,
    private readonly explorer: ExploreService,
  ) {}

  /** Runners, the last 30 days of automated runs, flaky tests, and what waits for a person. */
  @Get('projects/:key/test-automation')
  overview(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.suites.overview(ctx, key);
  }

  @Get('projects/:key/suites')
  list(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.suites.suites(ctx, key);
  }

  @Get('projects/:key/suites/:id')
  suite(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.suites.suite(ctx, key, id);
  }

  @Perm('manage_runs')
  @Post('projects/:key/suites')
  addSuite(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: SuiteDto) {
    return this.suites.saveSuite(ctx, key, dto);
  }

  @Perm('manage_runs')
  @Put('projects/:key/suites/:id')
  changeSuite(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SuiteDto) {
    return this.suites.saveSuite(ctx, key, dto, id);
  }

  @Perm('manage_runs')
  @Delete('projects/:key/suites/:id')
  deleteSuite(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.suites.deleteSuite(ctx, key, id);
  }

  /** Runs a suite now. dryRun shows how its steps read. */
  @Perm('manage_runs')
  @Post('projects/:key/suites/:id/run')
  run(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RunSuiteDto, @Query('dryRun') dryRun?: string) {
    return this.suites.run(ctx, key, id, dto, dryRun === 'true');
  }

  /** The suite as a Playwright test file, with variables read from the environment and no secrets in it. */
  @Get('projects/:key/suites/:id/playwright')
  playwright(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.suites.playwright(ctx, key, id);
  }

  @Get('projects/:key/suite-schedules')
  schedules(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.suites.schedules(ctx, key);
  }

  @Perm('manage_runs')
  @Post('projects/:key/suite-schedules')
  addSchedule(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: ScheduleDto) {
    return this.suites.saveSchedule(ctx, key, dto);
  }

  @Perm('manage_runs')
  @Put('projects/:key/suite-schedules/:id')
  changeSchedule(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ScheduleDto) {
    return this.suites.saveSchedule(ctx, key, dto, id);
  }

  @Perm('manage_runs')
  @Post('projects/:key/suite-schedules/:id/pause')
  pause(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.suites.switchSchedule(ctx, key, id, false);
  }

  @Perm('manage_runs')
  @Post('projects/:key/suite-schedules/:id/resume')
  resume(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.suites.switchSchedule(ctx, key, id, true);
  }

  @Perm('manage_runs')
  @Delete('projects/:key/suite-schedules/:id')
  deleteSchedule(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.suites.deleteSchedule(ctx, key, id);
  }

  @Get('projects/:key/explorations')
  explorations(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.explorer.explorations(ctx, key);
  }

  /** The pages a runner saw, what was wrong on them, and the tests drafted from them. */
  @Get('projects/:key/explorations/:id')
  exploration(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.explorer.exploration(ctx, key, id);
  }

  /** Queues a walk through an app for a runner. It opens pages only: no button is pressed and no form is sent. */
  @Perm('manage_runs')
  @Post('projects/:key/explorations')
  explore(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: ExploreDto) {
    return this.explorer.explore(ctx, key, dto);
  }

  /** Asks the team's model for tests of whole journeys. Those that name something the runner didn't see are left out. */
  @Perm('manage_tests')
  @Post('projects/:key/explorations/:id/ai-drafts')
  aiDrafts(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.explorer.aiDrafts(ctx, key, id);
  }

  /** Makes test cases of the drafts, and puts them in a suite when one is named. */
  @Perm('manage_tests')
  @Post('projects/:key/explorations/:id/accept')
  accept(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDraftsDto) {
    return this.explorer.accept(ctx, key, id, dto.ids, dto.suiteId);
  }

  @Perm('manage_tests')
  @Post('projects/:key/explorations/:id/reject')
  reject(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDraftsDto) {
    return this.explorer.reject(ctx, key, id, dto.ids);
  }

  /** Buttons and fields runners found under a new name. */
  @Get('projects/:key/heals')
  heals(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.explorer.heals(ctx, key);
  }

  /** Writes the new name into the test case, and into its shared steps when it comes from there. */
  @Perm('manage_tests')
  @Post('projects/:key/heals/:id/accept')
  acceptHeal(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.explorer.acceptHeal(ctx, key, id);
  }

  @Perm('manage_tests')
  @Post('projects/:key/heals/:id/dismiss')
  dismissHeal(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.explorer.dismissHeal(ctx, key, id);
  }

  @Post('runner/explorations/claim')
  claim(@Ctx() ctx: RequestContext, @Body() dto: ClaimExplorationDto) {
    return this.explorer.claim(ctx, dto.runner ?? 'runner');
  }

  @Post('runner/explorations/:id/result')
  report(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ExplorationResultDto) {
    return this.explorer.report(ctx, id, dto);
  }
}

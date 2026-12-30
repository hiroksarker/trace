import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { DaysQuery, ReleaseReportQuery, SaveReportDto, UpdateReportDto, ZoneQuery } from './test-insights.dto.js';
import { TestInsightsService } from './test-insights.service.js';

@Controller()
export class TestInsightsController {
  constructor(private readonly insights: TestInsightsService) {}

  /** A run's activity per day, progress with a forecast, defects and testers. */
  @Get('runs/:ref/insight')
  runInsight(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Query() q: ZoneQuery) {
    return this.insights.runInsight(ctx, ref, q.tz);
  }

  /** The tests of a run that still need a result, the likeliest to fail first, with the reasons. */
  @Get('runs/:ref/test-first')
  testFirst(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.insights.testFirst(ctx, ref);
  }

  /** The same as a run's insight, over every run of a milestone. */
  @Get('projects/:key/milestones/:id/insight')
  milestoneInsight(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Query() q: ZoneQuery) {
    return this.insights.milestoneInsight(ctx, key, id, q.tz);
  }

  /** Bugs that tests found, open ones first. */
  @Get('projects/:key/reports/defects')
  defectsReport(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: DaysQuery) {
    return this.insights.defects(ctx, key, q.days);
  }

  /** What each tester did, and what is still assigned to them. */
  @Get('projects/:key/reports/testers')
  testersReport(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: DaysQuery) {
    return this.insights.testers(ctx, key, q.days);
  }

  /** The cases that fail most. */
  @Get('projects/:key/reports/failing')
  failingReport(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: DaysQuery) {
    return this.insights.failing(ctx, key, q.days);
  }

  /** A release report as it is now, for a milestone or chosen runs. Nothing is saved. */
  @Get('projects/:key/release-report')
  releaseReport(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: ReleaseReportQuery) {
    const runs = q.runs?.split(',').map((r) => r.trim()).filter(Boolean);
    return this.insights.releaseReport(ctx, key, { milestone: q.milestone, runs }, q.tz);
  }

  /** Saved reports: your own, and those shared with the project. */
  @Get('projects/:key/saved-reports')
  savedReports(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.insights.saved(ctx, key);
  }

  /** Saves a release report with the numbers of this moment. */
  @Perm('browse')
  @Post('projects/:key/saved-reports')
  saveReport(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: SaveReportDto) {
    return this.insights.save(ctx, key, dto);
  }

  @Get('projects/:key/saved-reports/:id')
  savedReport(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.insights.one(ctx, key, id);
  }

  /** Changes a report's name, note or who sees it. Only its owner can. */
  @Perm('browse')
  @Patch('projects/:key/saved-reports/:id')
  updateReport(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateReportDto) {
    return this.insights.update(ctx, key, id, dto);
  }

  /** Takes today's numbers for a saved report. Only its owner can. */
  @Perm('browse')
  @Post('projects/:key/saved-reports/:id/refresh')
  @HttpCode(200)
  refreshReport(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Query() q: ZoneQuery) {
    return this.insights.refresh(ctx, key, id, q.tz);
  }

  @Perm('browse')
  @Delete('projects/:key/saved-reports/:id')
  deleteReport(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.insights.remove(ctx, key, id);
  }
}

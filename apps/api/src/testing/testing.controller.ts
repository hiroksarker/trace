import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Perm, ProjectFrom } from '../access/permissions.js';
import { PeopleOnly } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import {
  BulkCasesDto, BulkResultDto, CaseRefsDto, CreatePlanDto, RerunDto, ResultStatusDto, UpdatePlanDto, UpdateResultStatusDto, UpdateRunDto,
  AssignDto, CaseRulesDto, CreateCharterDto, CreateRunDto, ReviewDto, CreateTestCaseDto, FileDefectDto, MapCaseDto, RecordResultDto, RowResultDto, SavePlanDto, SharedStepsDto, SignOffDto,
  UpdateCharterDto, UpdateTestCaseDto,
} from './testing.dto.js';
import { TestingService } from './testing.service.js';

@Controller()
export class TestingController {
  constructor(private readonly testing: TestingService) {}

  @Perm('manage_tests')
  @Post('projects/:key/cases')
  createCase(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CreateTestCaseDto) {
    return this.testing.createCase(ctx, key, dto);
  }

  @Get('projects/:key/cases')
  listCases(
    @Ctx() ctx: RequestContext, @Param('key') key: string, @Query('feature') feature?: string, @Query('deleted') deleted?: string,
  ) {
    return this.testing.listCases(ctx, key, feature, deleted === 'true');
  }

  @Get('projects/:key/features')
  features(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.testing.features(ctx, key);
  }

  @Perm('manage_tests')
  @Patch('cases/:ref')
  updateCase(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: UpdateTestCaseDto) {
    return this.testing.updateCase(ctx, ref, dto);
  }

  @Get('projects/:key/case-rules')
  caseRules(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.testing.caseRules(ctx, key);
  }

  @Perm('administer')
  @PeopleOnly() @Put('projects/:key/case-rules')
  setCaseRules(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CaseRulesDto) {
    return this.testing.setCaseRules(ctx, key, dto);
  }

  @Perm('manage_tests')
  @Post('cases/:ref/submit')
  @HttpCode(200)
  submitCase(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.submitCase(ctx, ref);
  }

  @Perm('approve_tests')
  @PeopleOnly() @Post('cases/:ref/approve')
  @HttpCode(200)
  approveCase(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: ReviewDto) {
    return this.testing.approveCase(ctx, ref, dto.note);
  }

  @Perm('approve_tests')
  @PeopleOnly() @Post('cases/:ref/reject')
  @HttpCode(200)
  rejectCase(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: ReviewDto) {
    return this.testing.rejectCase(ctx, ref, dto.note);
  }

  @Perm('manage_tests')
  @Post('cases/:ref/deprecate')
  @HttpCode(200)
  deprecateCase(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.deprecateCase(ctx, ref);
  }

  @Perm('manage_tests')
  @Post('cases/:ref/restore')
  @HttpCode(200)
  restoreCase(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.deprecateCase(ctx, ref, true);
  }

  @Perm('manage_tests')
  @Post('cases/:ref/items')
  mapCase(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: MapCaseDto) {
    return this.testing.mapCase(ctx, ref, dto.ref);
  }

  @Perm('manage_tests')
  @Delete('cases/:ref/items/:itemRef')
  unmapCase(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Param('itemRef') itemRef: string) {
    return this.testing.unmapCase(ctx, ref, itemRef);
  }

  @Get('items/:ref/tests')
  itemTests(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.itemTests(ctx, ref);
  }

  @Get('projects/:key/test-overview')
  overview(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.testing.overview(ctx, key);
  }

  @Get('projects/:key/milestones')
  milestones(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.testing.milestones(ctx, key);
  }

  @Get('projects/:key/test-runs')
  runList(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.testing.runListWithPlans(ctx, key);
  }

  @Get('projects/:key/todo')
  todo(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query('user') user?: string) {
    return this.testing.todo(ctx, key, user);
  }

  @Get('projects/:key/test-reports')
  reports(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.testing.reports(ctx, key);
  }

  @Get('projects/:key/case-review')
  caseReview(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.testing.caseReview(ctx, key);
  }

  @Get('projects/:key/milestones/:id/plan')
  plan(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string) {
    return this.testing.plan(ctx, key, id);
  }

  @Perm('manage_runs')
  @Put('projects/:key/milestones/:id/plan')
  savePlan(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string, @Body() dto: SavePlanDto) {
    return this.testing.savePlan(ctx, key, id, dto);
  }

  @Perm('manage_runs')
  @Post('projects/:key/milestones/:id/signoff')
  @HttpCode(200)
  signOff(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string, @Body() dto: SignOffDto) {
    return this.testing.signOff(ctx, key, id, dto.note);
  }

  @Perm('manage_runs')
  @Delete('projects/:key/milestones/:id/signoff')
  withdrawSignOff(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string) {
    return this.testing.withdrawSignOff(ctx, key, id);
  }

  @Get('projects/:key/charters')
  charters(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query('release') release?: string) {
    return this.testing.charters(ctx, key, release);
  }

  @Perm('manage_runs')
  @Post('projects/:key/charters')
  createCharter(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CreateCharterDto) {
    return this.testing.createCharter(ctx, key, dto);
  }

  @Perm('execute_tests')
  @ProjectFrom('charter')
  @Patch('charters/:id')
  updateCharter(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() dto: UpdateCharterDto) {
    return this.testing.updateCharter(ctx, id, dto);
  }

  @Perm('manage_runs')
  @Post('runs/:ref/assign')
  @HttpCode(200)
  assign(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: AssignDto) {
    return this.testing.assign(ctx, ref, dto);
  }

  @Perm('manage_runs')
  @Post('runs/:ref/close')
  @HttpCode(200)
  closeRun(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.closeRun(ctx, ref);
  }

  @Get('runs/:ref/tests/:caseRef')
  runTest(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Param('caseRef') caseRef: string) {
    return this.testing.runTest(ctx, ref, caseRef);
  }

  @Get('cases/:ref')
  getCase(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.getCase(ctx, ref);
  }

  @Perm('manage_runs')
  @Post('projects/:key/runs')
  createRun(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CreateRunDto) {
    return this.testing.createRun(ctx, key, dto);
  }

  @Get('runs/:ref')
  getRun(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.getRun(ctx, ref);
  }

  @Perm('execute_tests')
  @Post('runs/:ref/results')
  recordResult(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: RecordResultDto) {
    return this.testing.recordResult(ctx, ref, dto);
  }

  @Perm(['execute_tests', 'create_items'])
  @Post('runs/:ref/results/:caseRef/defect')
  fileDefect(
    @Ctx() ctx: RequestContext,
    @Param('ref') ref: string,
    @Param('caseRef') caseRef: string,
    @Body() dto: FileDefectDto,
  ) {
    return this.testing.fileDefect(ctx, ref, caseRef, dto);
  }

  /** A result for one row of a test's data; rows count from 0. */
  @Perm('execute_tests')
  @Post('runs/:ref/results/:caseRef/rows/:row')
  recordRow(
    @Ctx() ctx: RequestContext, @Param('ref') ref: string, @Param('caseRef') caseRef: string,
    @Param('row', ParseIntPipe) row: number, @Body() dto: RowResultDto,
  ) {
    return this.testing.recordRow(ctx, ref, caseRef, row, dto);
  }

  // ---- shared steps ----

  @Get('projects/:key/shared-steps')
  sharedSteps(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.testing.sharedSteps(ctx, key);
  }

  @Get('projects/:key/shared-steps/:id/cases')
  sharedStepsUses(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.testing.sharedStepsUses(ctx, key, id);
  }

  @Perm('manage_tests')
  @Post('projects/:key/shared-steps')
  addSharedSteps(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: SharedStepsDto) {
    return this.testing.saveSharedSteps(ctx, key, dto);
  }

  /** Changes a shared set and every test case that uses it. */
  @Perm('manage_tests')
  @Put('projects/:key/shared-steps/:id')
  updateSharedSteps(
    @Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SharedStepsDto,
  ) {
    return this.testing.saveSharedSteps(ctx, key, dto, id);
  }

  /** Removes a shared set; the cases that use it keep the steps as their own. */
  @Perm('manage_tests')
  @Delete('projects/:key/shared-steps/:id')
  deleteSharedSteps(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.testing.deleteSharedSteps(ctx, key, id);
  }

  // ---- TestRail parity ----

  @Get('projects/:key/plans')
  plans(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.testing.plans(ctx, key);
  }

  @Perm('manage_runs')
  @Post('projects/:key/plans')
  createPlan(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CreatePlanDto) {
    return this.testing.createPlan(ctx, key, dto);
  }

  @Get('plans/:ref')
  getPlan(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.getPlan(ctx, ref);
  }

  @Perm('manage_runs')
  @Patch('plans/:ref')
  updatePlan(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: UpdatePlanDto) {
    return this.testing.updatePlan(ctx, ref, dto);
  }

  @Perm('manage_runs')
  @Post('plans/:ref/runs')
  addPlanRun(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: CreateRunDto) {
    return this.testing.addPlanRun(ctx, ref, dto);
  }

  @Perm('manage_runs')
  @Post('plans/:ref/close')
  @HttpCode(200)
  closePlan(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.closePlan(ctx, ref);
  }

  @Perm('manage_runs')
  @Patch('runs/:ref')
  updateRun(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: UpdateRunDto) {
    return this.testing.updateRun(ctx, ref, dto);
  }

  @Perm('manage_runs')
  @Post('runs/:ref/rerun')
  rerun(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: RerunDto) {
    return this.testing.rerun(ctx, ref, dto);
  }

  @Perm('manage_runs')
  @Post('runs/:ref/tests')
  addTests(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: CaseRefsDto) {
    return this.testing.addTests(ctx, ref, dto);
  }

  @Perm('manage_runs')
  @Post('runs/:ref/tests/remove')
  @HttpCode(200)
  removeTests(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: CaseRefsDto) {
    return this.testing.removeTests(ctx, ref, dto.caseRefs);
  }

  @Perm('execute_tests')
  @Post('runs/:ref/results/bulk')
  @HttpCode(200)
  bulkResult(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: BulkResultDto) {
    return this.testing.bulkResult(ctx, ref, dto);
  }

  @Get('runs/:ref/results.csv')
  @Header('content-type', 'text/csv; charset=utf-8')
  runCsv(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.runCsv(ctx, ref);
  }

  @Get('projects/:key/result-statuses')
  resultStatuses(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.testing.resultStatuses(ctx, key);
  }

  @Perm('administer')
  @Post('projects/:key/result-statuses')
  addResultStatus(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: ResultStatusDto) {
    return this.testing.addResultStatus(ctx, key, dto);
  }

  @Perm('administer')
  @Patch('projects/:key/result-statuses/:id')
  updateResultStatus(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string, @Body() dto: UpdateResultStatusDto) {
    return this.testing.updateResultStatus(ctx, key, id, dto);
  }

  @Perm('manage_tests')
  @Post('projects/:key/cases/bulk')
  @HttpCode(200)
  bulkCases(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: BulkCasesDto) {
    return this.testing.bulkCases(ctx, key, dto);
  }

  @Get('projects/:key/cases.csv')
  @Header('content-type', 'text/csv; charset=utf-8')
  casesCsv(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.testing.casesCsv(ctx, key);
  }

  @Perm('manage_tests')
  @Delete('cases/:ref')
  deleteCase(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.deleteCase(ctx, ref);
  }

  @Perm('manage_tests')
  @Post('cases/:ref/undelete')
  @HttpCode(200)
  undeleteCase(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.undeleteCase(ctx, ref);
  }

  @Get('cases/:ref/results')
  caseResults(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.caseResults(ctx, ref);
  }

  @Get('cases/:ref/history')
  caseHistory(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.testing.caseHistory(ctx, ref);
  }

  @Get('projects/:key/reports/comparison')
  comparison(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query('runs') runs?: string) {
    return this.testing.comparison(ctx, key, runs ? runs.split(',').map((r) => r.trim()).filter(Boolean) : undefined);
  }

  @Get('projects/:key/reports/distribution')
  distribution(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.testing.distribution(ctx, key);
  }

  @Get('projects/:key/reports/activity')
  activity(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query('days') days?: string) {
    return this.testing.activity(ctx, key, days ? Number(days) : undefined);
  }
}

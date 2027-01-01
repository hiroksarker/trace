import { BadRequestException, Body, Controller, createParamDecorator, Delete, type ExecutionContext, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import type { AccessRequest } from '../access/access.guard.js';
import { Perm } from '../access/permissions.js';
import { PeopleOnly } from '../auth/auth.guard.js';
import { PlanDraftsService } from './drafts.service.js';
import {
  AcceptPlanDraftDto, BaselineDto, BudgetDto, CostDto, CreateRecordDto, DecideChangeDto, PlanDraftDto, PlanPageDto, RecordsQuery, RecordWorkDto, TailorDto, UpdateRecordDto,
} from './plan.dto.js';
import { PlanService, type PlanCaller } from './plan.service.js';

/** The caller with their permissions in the route's project, which the access guard has worked out. */
const Caller = createParamDecorator((_: unknown, context: ExecutionContext): PlanCaller => {
  const req = context.switchToHttp().getRequest<AccessRequest>();
  const { membership, principal } = req.auth!;
  if (!membership) throw new BadRequestException('send the x-trace-workspace header');
  return {
    workspaceId: membership.workspaceId, userId: membership.userId, role: membership.role, actor: principal.actor,
    permissions: req.projectAccess?.[String(req.params.key).toUpperCase()]?.permissions ?? [],
  };
});

@Controller('projects/:key/plan')
export class PlanController {
  constructor(
    private readonly plan: PlanService,
    private readonly drafts: PlanDraftsService,
  ) {}

  /** The PMBOK Guide's processes and where the project stands on each, with its plan pages and newest baseline. */
  @Get()
  overview(@Caller() ctx: PlanCaller, @Param('key') key: string) {
    return this.plan.overview(ctx, key);
  }

  /** Marks a process as not needed or done elsewhere, with a reason, or takes that back. */
  @Perm('manage_plan')
  @Put('processes/:process')
  tailor(@Caller() ctx: PlanCaller, @Param('key') key: string, @Param('process') process: string, @Body() dto: TailorDto) {
    return this.plan.tailor(ctx, key, process, dto);
  }

  /** Register entries. Stakeholders need Edit work items, and the cost of a change needs Manage the project plan. */
  @Get('records')
  records(@Caller() ctx: PlanCaller, @Param('key') key: string, @Query() q: RecordsQuery) {
    return this.plan.records(ctx, key, q.kind);
  }

  @Perm('edit_items')
  @Post('records')
  createRecord(@Caller() ctx: PlanCaller, @Param('key') key: string, @Body() dto: CreateRecordDto) {
    return this.plan.createRecord(ctx, key, dto);
  }

  @Perm('edit_items')
  @Patch('records/:id')
  updateRecord(@Caller() ctx: PlanCaller, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateRecordDto) {
    return this.plan.updateRecord(ctx, key, id, dto);
  }

  @Perm('edit_items')
  @Delete('records/:id')
  removeRecord(@Caller() ctx: PlanCaller, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.plan.removeRecord(ctx, key, id);
  }

  /** Approves or rejects a change request, with a reason. People only. */
  @Perm('manage_plan')
  @PeopleOnly() @Post('records/:id/decision')
  decide(@Caller() ctx: PlanCaller, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: DecideChangeDto) {
    return this.plan.decide(ctx, key, id, dto);
  }

  /** Makes a task that carries out an entry, such as a risk's response, and links it. */
  @Perm(['create_items', 'edit_items'])
  @Post('records/:id/work')
  createWork(@Caller() ctx: PlanCaller, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: RecordWorkDto) {
    return this.plan.createWork(ctx, key, id, dto.title);
  }

  /** Writes a plan page from the project's data, or uses a page that is there. */
  @Perm('edit_items')
  @Post('pages')
  setPage(@Caller() ctx: PlanCaller, @Param('key') key: string, @Body() dto: PlanPageDto) {
    return this.plan.setPage(ctx, key, dto);
  }

  /** The budget, costs and earned value. */
  @Perm('manage_plan')
  @Get('budget')
  budget(@Caller() ctx: PlanCaller, @Param('key') key: string) {
    return this.plan.budget(ctx, key);
  }

  @Perm('manage_plan')
  @Put('budget')
  setBudget(@Caller() ctx: PlanCaller, @Param('key') key: string, @Body() dto: BudgetDto) {
    return this.plan.setBudget(ctx, key, dto);
  }

  @Perm('manage_plan')
  @Post('costs')
  addCost(@Caller() ctx: PlanCaller, @Param('key') key: string, @Body() dto: CostDto) {
    return this.plan.addCost(ctx, key, dto);
  }

  @Perm('manage_plan')
  @Delete('costs/:id')
  removeCost(@Caller() ctx: PlanCaller, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.plan.removeCost(ctx, key, id);
  }

  /** Keeps today's scope, dates and budget to compare later plans with. */
  @Perm('manage_plan')
  @Post('baselines')
  saveBaseline(@Caller() ctx: PlanCaller, @Param('key') key: string, @Body() dto: BaselineDto) {
    return this.plan.saveBaseline(ctx, key, dto.note);
  }

  /** AI drafts waiting for a person. */
  @Perm('edit_items')
  @Get('drafts')
  listDrafts(@Caller() ctx: PlanCaller, @Param('key') key: string) {
    return this.drafts.list(ctx, key);
  }

  /** Asks the workspace's model for work, pages and tests that close the gaps. Nothing is real until accepted. */
  @Perm('edit_items')
  @Post('drafts')
  draft(@Caller() ctx: PlanCaller, @Param('key') key: string, @Body() dto: PlanDraftDto) {
    return this.drafts.draft(ctx, key, dto);
  }

  /** Makes the real thing from a draft. Tests also need Write test cases, and work items Create work items. */
  @Perm('edit_items')
  @PeopleOnly() @Post('drafts/:id/accept')
  accept(@Caller() ctx: PlanCaller, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: AcceptPlanDraftDto) {
    return this.drafts.accept(ctx, key, id, dto.title);
  }

  @Perm('edit_items')
  @Post('drafts/:id/reject')
  reject(@Caller() ctx: PlanCaller, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.drafts.reject(ctx, key, id);
  }
}

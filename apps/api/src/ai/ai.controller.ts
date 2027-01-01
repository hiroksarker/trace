import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Perm, ProjectFrom } from '../access/permissions.js';
import { MinRole, PeopleOnly } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { AcceptDraftDto, AiOutcomeDto, AiUsageQuery, AssistDto, DesignRequestDto, DesignVersionQuery, EditDesignDto, ListDraftsQuery, RejectDraftDto, UpdateAiSettingsDto } from './ai.dto.js';
import { AiService } from './ai.service.js';
import { TestDesignService } from './design.service.js';
import { AiUsageService } from './usage.service.js';

@Controller()
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly design: TestDesignService,
    private readonly usage: AiUsageService,
  ) {}

  @Get('ai/settings')
  settings(@Ctx() ctx: RequestContext) {
    return this.ai.getSettings(ctx);
  }

  @MinRole('admin')
  @PeopleOnly() @Put('ai/settings')
  updateSettings(@Ctx() ctx: RequestContext, @Body() dto: UpdateAiSettingsDto) {
    return this.ai.updateSettings(ctx, dto);
  }

  @MinRole('admin')
  @PeopleOnly() @Delete('ai/settings')
  deleteSettings(@Ctx() ctx: RequestContext) {
    return this.ai.deleteSettings(ctx);
  }

  @Perm('manage_tests')
  @Post('items/:ref/test-drafts')
  draft(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.ai.draftTests(ctx, ref);
  }

  @Get('items/:ref/test-drafts')
  list(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Query() q: ListDraftsQuery) {
    return this.ai.listDrafts(ctx, ref, q.status);
  }

  @ProjectFrom('draft') @Perm('manage_tests')
  @PeopleOnly() @Post('ai/drafts/:id/accept')
  accept(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: AcceptDraftDto) {
    return this.ai.accept(ctx, id, dto);
  }

  @ProjectFrom('draft') @Perm('manage_tests')
  @Post('ai/drafts/:id/reject')
  reject(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: RejectDraftDto) {
    return this.ai.reject(ctx, id, dto);
  }

  /** The person who asked for a text says what they did with it. */
  @ProjectFrom('ai_call') @Perm('browse')
  @Post('ai/calls/:id/feedback')
  outcome(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: AiOutcomeDto) {
    return this.ai.setOutcome(ctx, id, dto.outcome);
  }

  /** How Trace's own AI did in a project: what people kept, how long it took and what it used. */
  @Get('projects/:key/ai-usage')
  aiUsage(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: AiUsageQuery) {
    return this.usage.forProject(ctx, key, q.days ?? 30);
  }

  /** Writes a reply, a status update, a summary of the talk or a clearer description. Nothing is saved. */
  @Perm('edit_items')
  @Post('items/:ref/assist')
  assist(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: AssistDto) {
    return this.ai.assist(ctx, ref, dto.kind);
  }

  // ---- test design from a ticket's requirements ----

  @Perm('manage_tests')
  @Post('items/:ref/requirements')
  requirements(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: DesignRequestDto) {
    return this.design.preview(ctx, ref, dto);
  }

  @Perm('manage_tests')
  @Post('items/:ref/test-design')
  generate(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: DesignRequestDto) {
    return this.design.generate(ctx, ref, dto);
  }

  @Get('items/:ref/test-design')
  designVersion(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Query() q: DesignVersionQuery) {
    return this.design.version(ctx, ref, q.version);
  }

  /** Changes what the newest version says; the result is a new version. */
  @Perm('manage_tests')
  @Put('items/:ref/test-design')
  editDesign(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: EditDesignDto) {
    return this.design.edit(ctx, ref, dto);
  }

  @Get('projects/:key/test-designs')
  recentDesigns(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.design.recent(ctx, key);
  }
}

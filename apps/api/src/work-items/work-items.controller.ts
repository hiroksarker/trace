import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Perm, ProjectFrom, itemUpdateNeeds } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import {
  AddCriterionDto,
  AddLinkDto,
  BacklogQuery,
  PickQuery,
  CreateWorkItemDto,
  LinkCoverageDto,
  ListWorkItemsQuery,
  NextQuery,
  UpdateWorkItemDto,
} from './work-items.dto.js';
import { WorkItemsService } from './work-items.service.js';

@Controller()
export class WorkItemsController {
  constructor(private readonly items: WorkItemsService) {}

  @Perm('create_items')
  @Post('projects/:key/items')
  create(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CreateWorkItemDto) {
    return this.items.create(ctx, key, dto);
  }

  @Get('projects/:key/items')
  list(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: ListWorkItemsQuery) {
    return this.items.list(ctx, key, q);
  }

  /** A few stories, epics or tasks matching some words, for pickers; never the whole project. */
  @Get('projects/:key/items/pick')
  pick(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: PickQuery) {
    return this.items.pick(ctx, key, q);
  }

  @Get('projects/:key/backlog')
  backlog(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: BacklogQuery) {
    return this.items.backlog(ctx, key, q);
  }

  @Get('items/:ref')
  get(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.items.get(ctx, ref);
  }

  @Perm(itemUpdateNeeds)
  @Patch('items/:ref')
  update(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: UpdateWorkItemDto) {
    return this.items.update(ctx, ref, dto);
  }

  @Post('items/:ref/criteria')
  addCriterion(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: AddCriterionDto) {
    return this.items.addCriterion(ctx, ref, dto.text);
  }

  @ProjectFrom('criterion') @Perm('manage_tests')
  @Post('criteria/:id/coverage')
  linkCoverage(
    @Ctx() ctx: RequestContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: LinkCoverageDto,
  ) {
    return this.items.linkCoverage(ctx, id, dto.testCaseRef);
  }

  @Get('projects/:key/next')
  next(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: NextQuery) {
    return this.items.next(ctx, key, q.type);
  }

  @Get('items/:ref/transitions')
  transitions(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.items.transitionsFor(ctx, ref);
  }

  @Get('link-types')
  linkTypes() {
    return this.items.linkTypes();
  }

  @Perm('edit_items')
  @Post('items/:ref/links')
  addLink(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: AddLinkDto) {
    return this.items.addLink(ctx, ref, dto.label, dto.ref);
  }

  @Perm('edit_items')
  @Delete('items/:ref/links/:id')
  removeLink(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.items.removeLink(ctx, ref, id);
  }

  /** Stars an item for the caller, to find it again under For you. Anyone who can see it may star it. */
  @Perm('browse')
  @Put('items/:ref/star')
  star(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.items.star(ctx, ref, true);
  }

  @Perm('browse')
  @Delete('items/:ref/star')
  unstar(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.items.star(ctx, ref, false);
  }

  @Post('items/:ref/claim')
  claim(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.items.claim(ctx, ref);
  }

  @Delete('items/:ref/claim')
  release(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.items.release(ctx, ref);
  }
}

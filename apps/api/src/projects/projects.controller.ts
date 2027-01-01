import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { PeopleOnly } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { CompleteSprintDto, CreateProductGoalDto, CreateProjectDto, CreateReleaseDto, CreateSprintDto, DeleteProjectDto, RankItemDto, SprintRetroDto, StartSprintDto, UpdateProductGoalDto, UpdateSprintDto } from './projects.dto.js';
import { ScrumService } from './scrum.service.js';
import { SprintsService } from './sprints.service.js';
import { ProjectsService } from './projects.service.js';

@Controller()
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly sprints: SprintsService,
    private readonly scrum: ScrumService,
  ) {}

  @Post('projects')
  create(@Ctx() ctx: RequestContext, @Body() dto: CreateProjectDto) {
    return this.projects.create(ctx, dto);
  }

  @Get('projects')
  list(@Ctx() ctx: RequestContext) {
    return this.projects.list(ctx);
  }

  @Get('projects/:key')
  get(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.projects.get(ctx, key);
  }

  /** Deletes a project and everything in it, for good. */
  @PeopleOnly() @Perm('administer')
  @Delete('projects/:key')
  remove(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: DeleteProjectDto) {
    return this.projects.remove(ctx, key, dto.confirm);
  }

  @Perm('manage_releases')
  @Post('projects/:key/releases')
  createRelease(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CreateReleaseDto) {
    return this.projects.createRelease(ctx, key, dto);
  }

  @Perm('manage_releases')
  @Post('projects/:key/sprints')
  createSprint(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CreateSprintDto) {
    return this.projects.createSprint(ctx, key, dto);
  }

  @Perm('manage_releases')
  @Patch('projects/:key/sprints/:id')
  updateSprint(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateSprintDto) {
    return this.sprints.update(ctx, key, id, dto);
  }

  @Perm('manage_releases')
  @Post('projects/:key/sprints/:id/start')
  startSprint(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: StartSprintDto) {
    return this.sprints.start(ctx, key, id, dto);
  }

  @Perm('manage_releases')
  @Post('projects/:key/sprints/:id/complete')
  completeSprint(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CompleteSprintDto) {
    return this.sprints.complete(ctx, key, id, dto);
  }

  @Get('projects/:key/sprints/:id/report')
  sprintReport(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.sprints.report(ctx, key, id);
  }

  /** Drag in the backlog: a new place, and a new sprint when it crosses into one. */
  @Perm('edit_items')
  @Post('projects/:key/backlog/rank')
  rank(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: RankItemDto) {
    return this.sprints.rank(ctx, key, dto);
  }

  /** The Product Goal the backlog works toward, and the ones before it. */
  @Get('projects/:key/product-goals')
  productGoals(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.scrum.productGoals(ctx, key);
  }

  @Perm('manage_releases')
  @Post('projects/:key/product-goals')
  createProductGoal(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CreateProductGoalDto) {
    return this.scrum.createProductGoal(ctx, key, dto);
  }

  @Perm('manage_releases')
  @Patch('projects/:key/product-goals/:id')
  updateProductGoal(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateProductGoalDto) {
    return this.scrum.updateProductGoal(ctx, key, id, dto);
  }

  /** Completed sprints with their goal, review verdict and retrospective. */
  @Get('projects/:key/sprints-history')
  sprintHistory(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.scrum.history(ctx, key);
  }

  /** The Sprint Retrospective is the whole team's, so anyone who can edit work can hold it. */
  @Perm('edit_items')
  @Post('projects/:key/sprints/:id/retro')
  sprintRetro(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SprintRetroDto) {
    return this.scrum.retro(ctx, key, id, dto);
  }
}

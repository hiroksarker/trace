import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { ReportSettingsDto, SprintReportQuery, SprintTeamDto, TeamDto } from './sprint-reports.dto.js';
import { SprintReportsService } from './sprint-reports.service.js';

@Controller('projects/:key')
export class SprintReportsController {
  constructor(private readonly reports: SprintReportsService) {}

  /** The project's teams, with their people, filter and capacity. */
  @Get('teams')
  teams(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.reports.teams(ctx, key);
  }

  @Perm('manage_releases')
  @Post('teams')
  createTeam(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: TeamDto) {
    return this.reports.createTeam(ctx, key, dto);
  }

  @Perm('manage_releases')
  @Patch('teams/:id')
  updateTeam(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: TeamDto) {
    return this.reports.updateTeam(ctx, key, id, dto);
  }

  @Perm('manage_releases')
  @Delete('teams/:id')
  removeTeam(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.reports.removeTeam(ctx, key, id);
  }

  /** A sprint's report for every team: velocity, last sprint, capacity and plan. Kept as it was once the sprint closes. */
  @Get('sprint-reports')
  sprintReports(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: SprintReportQuery) {
    return this.reports.get(ctx, key, q.sprint);
  }

  /** Which sections and columns the report shows, the velocity window, and the targets. */
  @Perm('manage_releases')
  @Put('sprint-reports/settings')
  saveSettings(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: ReportSettingsDto) {
    return this.reports.saveSettings(ctx, key, dto);
  }

  /** A team's capacity for one sprint, and its notes. */
  @Perm('manage_releases')
  @Put('sprint-reports/:id/teams/:teamId')
  planTeam(
    @Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string,
    @Param('teamId', new ParseUUIDPipe()) teamId: string, @Body() dto: SprintTeamDto,
  ) {
    return this.reports.planTeam(ctx, key, id, teamId, dto);
  }

  /** Works a finished sprint's kept report out again, with today's teams. */
  @Perm('manage_releases')
  @Post('sprint-reports/:id/rebuild')
  rebuildReport(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.reports.rebuild(ctx, key, id);
  }
}

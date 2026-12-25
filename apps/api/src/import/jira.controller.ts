import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { IsEmail, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import { MinRole } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { CreateFormService } from '../work-rules/create-form.service.js';
import { JIRA_MAX_LIMIT, JiraService } from './jira.service.js';

export class ConnectJiraDto {
  @IsString() @Length(3, 200) site!: string;
  @IsEmail() email!: string;
  @IsString() @Length(8, 500) token!: string;
}

export class ImportFromJiraDto {
  @IsString() @Length(1, 2000) jql!: string;
  @IsOptional() @IsInt() @Min(1) @Max(JIRA_MAX_LIMIT) limit?: number;
}

export class SyncFromJiraDto {
  @IsString() @Length(1, 2000) jql!: string;
}

export class CopyFormDto {
  /** The Jira project, such as PE; the one the last sync read when left out. */
  @IsOptional() @Matches(/^[A-Za-z][A-Za-z0-9_]{0,49}$/, { message: 'projectKey is a Jira project key, such as PE' }) projectKey?: string;
}

/** Connects a workspace to Jira Cloud and imports issues straight from it. */
@Controller()
export class JiraController {
  constructor(
    private readonly jira: JiraService,
    private readonly forms: CreateFormService,
  ) {}

  @Get('jira/settings')
  settings(@Ctx() ctx: RequestContext) {
    return this.jira.getSettings(ctx);
  }

  @MinRole('admin')
  @Put('jira/settings')
  connect(@Ctx() ctx: RequestContext, @Body() dto: ConnectJiraDto) {
    return this.jira.connect(ctx, dto);
  }

  @MinRole('admin')
  @Delete('jira/settings')
  disconnect(@Ctx() ctx: RequestContext) {
    return this.jira.disconnect(ctx);
  }

  @Perm('administer')
  @Post('projects/:key/import/jira-api')
  importIssues(
    @Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: ImportFromJiraDto, @Query('dryRun') dryRun?: string,
  ) {
    return this.jira.importIssues(ctx, key, dto, dryRun === 'true' || dryRun === '1');
  }

  /** Makes the Create window ask for what Jira's does: its fields, choices, required marks and defaults. */
  @Perm('administer')
  @Post('projects/:key/create-forms/from-jira')
  async copyForms(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CopyFormDto) {
    const { projectKey, screens } = await this.jira.createScreens(ctx, key, dto.projectKey, await this.forms.typeNames(ctx, key));
    return { projectKey, ...(await this.forms.copyFromJira(ctx, key, screens)) };
  }

  @Get('projects/:key/import/jira-api/sync')
  syncStatus(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.jira.syncStatus(ctx, key);
  }

  @Perm('administer')
  @Post('projects/:key/import/jira-api/sync')
  startSync(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: SyncFromJiraDto) {
    return this.jira.startSync(ctx, key, dto);
  }

  @Perm('administer')
  @Delete('projects/:key/import/jira-api/sync')
  stopSync(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.jira.stopSync(ctx, key);
  }
}

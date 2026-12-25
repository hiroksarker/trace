import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { IsEmail, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { MinRole } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { TestRailService } from './testrail.service.js';

export class ConnectTestRailDto {
  @IsString() @Length(3, 300) site!: string;
  @IsEmail() email!: string;
  /** A TestRail API key, or the account password where API keys are off. */
  @IsString() @Length(4, 500) key!: string;
}

export class ImportFromTestRailDto {
  @IsInt() @Min(1) project!: number;
  @IsOptional() @IsInt() @Min(1) suite?: number;
}

export class ImportTestRailRunsDto {
  @IsInt() @Min(1) project!: number;
  @IsOptional() @IsInt() @Min(1) suite?: number;
  /** Only runs created in the last this many days. */
  @IsOptional() @IsInt() @Min(1) @Max(3650) days?: number;
  /** Newest runs to bring in (default 100, up to 1000). */
  @IsOptional() @IsInt() @Min(1) @Max(1000) limit?: number;
}

/** Connects a workspace to TestRail and imports test cases, runs and results straight from it. */
@Controller()
export class TestRailController {
  constructor(private readonly testrail: TestRailService) {}

  @Get('testrail/settings')
  settings(@Ctx() ctx: RequestContext) {
    return this.testrail.getSettings(ctx);
  }

  @MinRole('admin')
  @Put('testrail/settings')
  connect(@Ctx() ctx: RequestContext, @Body() dto: ConnectTestRailDto) {
    return this.testrail.connect(ctx, dto);
  }

  @MinRole('admin')
  @Delete('testrail/settings')
  disconnect(@Ctx() ctx: RequestContext) {
    return this.testrail.disconnect(ctx);
  }

  @MinRole('admin')
  @Get('testrail/projects')
  projects(@Ctx() ctx: RequestContext) {
    return this.testrail.projects(ctx);
  }

  @Perm('administer')
  @Post('projects/:key/import/testrail-api')
  importCases(
    @Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: ImportFromTestRailDto, @Query('dryRun') dryRun?: string,
  ) {
    return this.testrail.importCases(ctx, key, dto, dryRun === 'true' || dryRun === '1');
  }

  @Perm('administer')
  @Post('projects/:key/import/testrail-runs')
  importRuns(
    @Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: ImportTestRailRunsDto, @Query('dryRun') dryRun?: string,
  ) {
    return this.testrail.importRuns(ctx, key, dto, dryRun === 'true' || dryRun === '1');
  }
}

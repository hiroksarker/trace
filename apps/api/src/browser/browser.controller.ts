import { Body, Controller, Get, Headers, Param, ParseIntPipe, Post, Query, Req, Res, StreamableFile } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUrl, Length, Max, Min, ValidateNested,
} from 'class-validator';
import { Ctx, type RequestContext } from '../common/context.js';
import { BrowserService, MAX_BROWSER_CASES } from './browser.service.js';

export class StartBrowserRunDto {
  @IsOptional() @IsString() @Length(1, 200) name?: string;
  /** Where the app under test runs, such as https://staging.example.com; steps' addresses are relative to it. */
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true }) baseUrl!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_BROWSER_CASES) @IsString({ each: true }) caseRefs?: string[];
  @IsOptional() @IsString() @Length(1, 100) tag?: string;
}

export class ClaimDto {
  /** A name for this runner, shown on the results it records. */
  @IsOptional() @IsString() @Length(1, 60) runner?: string;
}

export class StepReportDto {
  @IsInt() @Min(1) @Max(1000) index!: number;
  @IsIn(['passed', 'failed', 'skipped']) status!: 'passed' | 'failed' | 'skipped';
  @IsOptional() @IsString() @Length(0, 2000) note?: string;
  @IsOptional() @IsInt() @Min(0) ms?: number;
}

export class JobReportDto {
  @IsIn(['passed', 'failed', 'blocked']) status!: 'passed' | 'failed' | 'blocked';
  @IsOptional() @IsString() @Length(0, 4000) message?: string;
  @IsOptional() @IsInt() @Min(0) durationMs?: number;
  @IsArray() @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => StepReportDto) steps!: StepReportDto[];
  @IsOptional() @IsString() @Length(1, 60) runner?: string;
}

const flag = (v?: string) => (v === undefined ? undefined : v === 'true');

@Controller()
export class BrowserController {
  constructor(private readonly browser: BrowserService) {}

  /** Plans the cases and queues the readable ones for a runner. dryRun shows the plan only. */
  @Perm('manage_runs')
  @Post('projects/:key/browser-runs')
  start(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: StartBrowserRunDto, @Query('dryRun') dryRun?: string, @Query('ai') ai?: string) {
    return this.browser.start(ctx, key, dto, dryRun === 'true', flag(ai));
  }

  @Get('runs/:ref/browser-queue')
  queue(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.browser.queue(ctx, ref);
  }

  @Post('runner/claim')
  claim(@Ctx() ctx: RequestContext, @Body() dto: ClaimDto) {
    return this.browser.claim(ctx, dto.runner ?? 'runner');
  }

  @Post('runner/jobs/:id/shots/:step')
  shot(
    @Ctx() ctx: RequestContext, @Param('id') id: string, @Param('step', ParseIntPipe) step: number,
    @Headers('content-type') type: string, @Req() req: { body: Buffer },
  ) {
    return this.browser.addShot(ctx, id, step, (type ?? '').split(';')[0].trim(), req.body);
  }

  @Post('runner/jobs/:id/result')
  report(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() dto: JobReportDto) {
    return this.browser.report(ctx, id, dto, dto.runner ?? 'runner');
  }

  @Get('shots/:id')
  async image(@Ctx() ctx: RequestContext, @Param('id') id: string, @Res({ passthrough: true }) res: { set(h: Record<string, string>): void }) {
    const s = await this.browser.shot(ctx, id);
    res.set({ 'content-type': s.mime, 'cache-control': 'private, max-age=86400' });
    return new StreamableFile(s.data);
  }
}

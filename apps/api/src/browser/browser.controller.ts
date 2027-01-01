import { Body, Controller, Delete, Get, Headers, Param, ParseEnumPipe, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Req, Res, StreamableFile } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, IsUrl, Length, Matches, Max, Min, ValidateNested,
} from 'class-validator';
import { Ctx, type RequestContext } from '../common/context.js';
import { FailuresService } from './failures.service.js';
import { MOVE_KINDS, type MoveKind } from './run-map.js';
import { RerunService } from './rerun.service.js';
import { RunMapService } from './run-map.service.js';
import { PicturesService } from './pictures.service.js';
import { runnerVersion } from './runner-version.js';
import { BrowserService, MAX_BROWSER_CASES } from './browser.service.js';

export class StartBrowserRunDto {
  @IsOptional() @IsString() @Length(1, 200) name?: string;
  /** Where the app under test runs, such as https://staging.example.com; steps' addresses are relative to it. */
  @IsOptional() @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true }) baseUrl?: string;
  /** Takes the address, and the values of `{{variables}}`, from one of the project's environments. */
  @IsOptional() @IsUUID() environmentId?: string;
  /** Let the runner find a renamed button or field again, and say so. Off unless asked for. */
  @IsOptional() @IsBoolean() heal?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_BROWSER_CASES) @IsString({ each: true }) caseRefs?: string[];
  @IsOptional() @IsString() @Length(1, 100) tag?: string;
}

export class RerunTestsDto {
  /** Tests of this run, such as ["WEB-TC-4"]; every failed one when left out. */
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsString({ each: true }) caseRefs?: string[];
}

export class VariableDto {
  @IsString() @Length(1, 40) name!: string;
  /** Leave it out for a secret to keep the one saved. */
  @IsOptional() @IsString() @Length(0, 4000) value?: string;
  /** Kept encrypted, and never shown again. */
  @IsOptional() @IsBoolean() secret?: boolean;
}

export class LoginDto {
  @IsString() @Length(1, 200) user!: string;
  /** Leave it out to keep the one saved. Kept encrypted, and never shown again. */
  @IsOptional() @IsString() @Length(1, 1000) password?: string;
}

export class EnvironmentDto {
  @IsString() @Length(1, 60) @Matches(/\S/) name!: string;
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true }) baseUrl!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => VariableDto) variables?: VariableDto[];
  /** For a site that makes the browser ask before it opens. Null takes it away. */
  @IsOptional() @ValidateNested() @Type(() => LoginDto) login?: LoginDto | null;
}

export class HealedDto {
  @IsString() @Length(1, 300) from!: string;
  @IsString() @Length(1, 300) to!: string;
}

export class LookDto {
  @IsUUID() picture!: string;
  @IsString() @Length(1, 300) name!: string;
  @IsIn(['new', 'same', 'changed']) state!: 'new' | 'same' | 'changed';
  @IsNumber() @Min(0) @Max(1) changed!: number;
}

export class ProblemDto {
  @IsIn(['script', 'console', 'request']) kind!: 'script' | 'console' | 'request';
  @IsString() @Length(1, 500) text!: string;
  /** What a request answered. */
  @IsOptional() @IsInt() @Min(100) @Max(999) status?: number;
}

export class PictureNameDto {
  @IsString() @Length(1, 300) name!: string;
}

export class DecidePictureDto {
  /** The `latestVersion` of the picture that was looked at, so a newer one is never decided unseen. */
  @IsString() @Length(1, 64) version!: string;
}

export class MoveDto {
  @IsInt() @Min(0) @Max(20_000) seq!: number;
  @IsInt() @Min(0) @Max(1000) step!: number;
  @IsIn(MOVE_KINDS) kind!: MoveKind;
  /** The page, such as /orders/:id. */
  @IsString() @Length(1, 300) page!: string;
  @IsOptional() @IsString() @Length(0, 300) target?: string;
  /** x, y, width and height, as parts of the window. */
  @IsOptional() @IsArray() @ArrayMinSize(4) @ArrayMaxSize(4) @IsNumber({}, { each: true }) @Min(-1000, { each: true }) @Max(1000, { each: true }) box?: number[];
}

export class MovesDto {
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => MoveDto) moves!: MoveDto[];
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
  /** What an API call answered. */
  @IsOptional() @IsString() @Length(0, 2000) info?: string;
  /** Buttons and fields found under another name. */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => HealedDto) healed?: HealedDto[];
  /** Pages compared with their approved pictures. */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => LookDto) looks?: LookDto[];
  /** Script errors, console errors and failed requests during the step. */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ProblemDto) problems?: ProblemDto[];
  /** When the step began, in ms from the start of the video. */
  @IsOptional() @IsInt() @Min(0) at?: number;
}

export class JobReportDto {
  @IsIn(['passed', 'failed', 'blocked', 'skipped']) status!: 'passed' | 'failed' | 'blocked' | 'skipped';
  @IsOptional() @IsString() @Length(0, 4000) message?: string;
  @IsOptional() @IsInt() @Min(0) durationMs?: number;
  @IsArray() @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => StepReportDto) steps!: StepReportDto[];
  @IsOptional() @IsString() @Length(1, 60) runner?: string;
}

const flag = (v?: string) => (v === undefined ? undefined : v === 'true');

@Controller()
export class BrowserController {
  constructor(
    private readonly browser: BrowserService,
    private readonly pictures: PicturesService,
    private readonly failures: FailuresService,
    private readonly maps: RunMapService,
    private readonly reruns: RerunService,
  ) {}

  /** Plans the cases and queues the readable ones for a runner. dryRun shows the plan only. */
  @Perm('manage_runs')
  @Post('projects/:key/browser-runs')
  start(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: StartBrowserRunDto, @Query('dryRun') dryRun?: string, @Query('ai') ai?: string) {
    return this.browser.start(ctx, key, dto, dryRun === 'true', flag(ai));
  }

  /** Where the project's apps run, with the values tests use. A secret only says that it is set. */
  @Get('projects/:key/environments')
  environments(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.browser.environments(ctx, key);
  }

  @Perm('manage_runs')
  @Post('projects/:key/environments')
  addEnvironment(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: EnvironmentDto) {
    return this.browser.saveEnvironment(ctx, key, dto);
  }

  @Perm('manage_runs')
  @Put('projects/:key/environments/:id')
  changeEnvironment(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EnvironmentDto) {
    return this.browser.saveEnvironment(ctx, key, dto, id);
  }

  @Perm('manage_runs')
  @Delete('projects/:key/environments/:id')
  deleteEnvironment(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.browser.deleteEnvironment(ctx, key, id);
  }

  @Get('runs/:ref/browser-queue')
  queue(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.browser.queue(ctx, ref);
  }

  @Post('runner/claim')
  claim(@Ctx() ctx: RequestContext, @Body() dto: ClaimDto, @Headers('x-trace-runner') version?: string) {
    return this.browser.claim(ctx, dto.runner ?? 'runner', runnerVersion(version));
  }

  @Post('runner/jobs/:id/shots/:step')
  shot(
    @Ctx() ctx: RequestContext, @Param('id') id: string, @Param('step', ParseIntPipe) step: number,
    @Headers('content-type') type: string, @Req() req: { body: Buffer },
  ) {
    return this.browser.addShot(ctx, id, step, (type ?? '').split(';')[0].trim(), req.body);
  }

  /** The approved picture for a page, as a PNG; 204 when nobody has approved one. */
  @Get('runner/jobs/:id/pictures')
  async approvedPicture(@Ctx() ctx: RequestContext, @Param('id') id: string, @Res({ passthrough: true }) res: { status(n: number): void }, @Query('name') name?: string) {
    const png = await this.pictures.approved(ctx, id, name);
    if (png) return new StreamableFile(png, { type: 'image/png' });
    res.status(204);
  }

  @Post('runner/jobs/:id/pictures/:step/same')
  samePicture(@Ctx() ctx: RequestContext, @Param('id') id: string, @Param('step', ParseIntPipe) step: number, @Body() dto: PictureNameDto) {
    return this.pictures.same(ctx, id, step, dto.name);
  }

  /** A page that is new or looks different, as a PNG. Areas are "x,y,width,height" joined by ";". */
  @Post('runner/jobs/:id/pictures/:step')
  keepPicture(
    @Ctx() ctx: RequestContext, @Param('id') id: string, @Param('step', ParseIntPipe) step: number, @Req() req: { body: Buffer },
    @Query('name') name?: string, @Query('changed') changed?: string, @Query('areas') areas?: string, @Query('runner') runner?: string,
  ) {
    return this.pictures.keep(ctx, id, step, req.body, { name, changed, areas, runner });
  }

  /** Every page tests compare, those that wait for a person first. */
  @Get('projects/:key/pictures')
  listPictures(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.pictures.list(ctx, key);
  }

  @Get('projects/:key/pictures/:id')
  picture(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.pictures.one(ctx, key, id);
  }

  /** The picture itself: `approved`, or the `latest` one that differs from it. */
  @Get('projects/:key/pictures/:id/:which')
  async pictureFile(
    @Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string,
    @Param('which', new ParseEnumPipe({ approved: 'approved', latest: 'latest' })) which: 'approved' | 'latest', @Res({ passthrough: true }) res: { set(h: Record<string, string>): void },
  ) {
    const png = await this.pictures.image(ctx, key, id, which);
    res.set({ 'cache-control': 'private, no-cache' });
    return new StreamableFile(png, { type: 'image/png' });
  }

  /** The page should look like this from now on. */
  @Perm('manage_tests')
  @Post('projects/:key/pictures/:id/approve')
  approvePicture(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecidePictureDto) {
    return this.pictures.decide(ctx, key, id, dto.version, true);
  }

  /** The change is a mistake in the app: the approved picture stays, and the test goes on failing until the page matches it. */
  @Perm('manage_tests')
  @Post('projects/:key/pictures/:id/bug')
  pictureIsBug(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecidePictureDto) {
    return this.pictures.decide(ctx, key, id, dto.version, false);
  }

  @Perm('manage_tests')
  @Delete('projects/:key/pictures/:id')
  removePicture(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.pictures.remove(ctx, key, id);
  }

  /** A video of the whole test, as WebM. The newest five of each test are kept. */
  @Post('runner/jobs/:id/video')
  addVideo(@Ctx() ctx: RequestContext, @Param('id') id: string, @Req() req: { body: Buffer }) {
    return this.browser.addVideo(ctx, id, req.body);
  }

  /** The video of a result, by the result's id. */
  @Get('videos/:id')
  async video(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: { set(h: Record<string, string>): void }) {
    const data = await this.browser.video(ctx, id);
    res.set({ 'cache-control': 'private, max-age=86400' });
    return new StreamableFile(data, { type: 'video/webm' });
  }

  /** What a running test just did, and on which page. */
  @Post('runner/jobs/:id/moves')
  addMoves(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() dto: MovesDto) {
    return this.maps.addMoves(ctx, id, dto.moves);
  }

  /** What a page looks like, as a JPEG. The first picture of each page in a run is kept. */
  @Post('runner/jobs/:id/pages')
  addPage(@Ctx() ctx: RequestContext, @Param('id') id: string, @Req() req: { body: Buffer }, @Query('path') path?: string) {
    return this.maps.addPage(ctx, id, path, req.body);
  }

  /** What a running test shows right now, as a JPEG. */
  @Post('runner/jobs/:id/screen')
  addScreen(@Ctx() ctx: RequestContext, @Param('id') id: string, @Req() req: { body: Buffer }) {
    return this.maps.addScreen(ctx, id, req.body);
  }

  /** The newest picture of a test that runs, by its result's id; 404 once it is over. */
  @Get('live-screens/:id')
  async liveScreen(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: { set(h: Record<string, string>): void }) {
    const data = await this.maps.screen(ctx, id);
    res.set({ 'cache-control': 'no-store' });
    return new StreamableFile(data, { type: 'image/jpeg' });
  }

  /** The pages a browser run went to, the ways between them, and where each test is now. */
  @Get('runs/:ref/map')
  runMap(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.maps.ofRun(ctx, ref);
  }

  /** The picture of a page on a run's map. */
  @Get('run-pages/:id')
  async pagePicture(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: { set(h: Record<string, string>): void }) {
    const data = await this.maps.page(ctx, id);
    res.set({ 'cache-control': 'private, max-age=86400' });
    return new StreamableFile(data, { type: 'image/jpeg' });
  }

  /** What failed in a browser run and why, what failed or was fixed since the time before, and a prompt for a coding agent. */
  @Get('runs/:ref/failures')
  runFailures(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.failures.ofRun(ctx, ref);
  }

  /** Runs the failed tests of an automated run again, the same way: a new run with only those tests. */
  @Perm('manage_runs')
  @Post('runs/:ref/rerun-tests')
  rerunTests(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: RerunTestsDto) {
    return this.reruns.start(ctx, ref, dto.caseRefs);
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

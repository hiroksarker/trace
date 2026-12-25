import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { ReposService } from './repos.service.js';

export class ConnectRepoDto {
  /** `owner/name`, an organization (`acme`), or either's GitHub address. */
  @IsString() @Length(3, 300) repo!: string;
  /** A GitHub token that can manage the repository's webhooks. Stored encrypted; never shown again. */
  @IsString() @Length(10, 400) token!: string;
  /** Where GitHub reaches Trace, when it differs from PUBLIC_URL (a tunnel, another domain). */
  @IsOptional() @IsString() @Length(0, 300) baseUrl?: string;
}

export class BrowseReposDto {
  /** An organization or person, such as acme or https://github.com/orgs/acme. */
  @IsString() @Length(1, 300) owner!: string;
  @IsString() @Length(10, 400) token!: string;
}

export class BackfillDto {
  /** How far back to read, in days (default 90). */
  @IsOptional() @IsInt() @Min(1) @Max(365) days?: number;
}

/** A project's GitHub repositories: connect one and Trace makes its webhook, then keeps it healthy. */
@Controller('projects/:key/repositories')
export class ReposController {
  constructor(private readonly repos: ReposService) {}

  @Get()
  list(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.repos.list(ctx, key);
  }

  @Perm('administer')
  @Post()
  connect(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: ConnectRepoDto) {
    return this.repos.connect(ctx, key, dto);
  }

  /** Lists an organization's repositories with the token, to pick several when an organization webhook isn't possible. */
  @Perm('administer')
  @Post('browse')
  @HttpCode(200)
  browse(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: BrowseReposDto) {
    return this.repos.browse(ctx, key, dto);
  }

  @Perm('administer')
  @Post(':id/check')
  @HttpCode(200)
  check(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.repos.check(ctx, key, id);
  }

  /** Links past pull requests, branches and commits to the items they name; runs in the background. */
  @Perm('administer')
  @Post(':id/backfill')
  @HttpCode(202)
  backfill(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: BackfillDto) {
    return this.repos.backfill(ctx, key, id, dto);
  }

  @Perm('administer')
  @Post(':id/test')
  @HttpCode(200)
  test(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.repos.check(ctx, key, id, { ping: true });
  }

  @Perm('administer')
  @Delete(':id')
  disconnect(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.repos.disconnect(ctx, key, id);
  }
}

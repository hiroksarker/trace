import { Body, Controller, Delete, Get, Param, Patch, Post, Res, StreamableFile } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, Length } from 'class-validator';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { ConfluenceSyncService } from './confluence.service.js';

export class LinkSpacesDto {
  /** Space keys, such as ACME. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsString({ each: true }) @Length(1, 255, { each: true }) spaces?: string[];
  /** Every space the connection can see. */
  @IsOptional() @IsBoolean() all?: boolean;
  /** Run again on its own every hour (TRACE_CONFLUENCE_SYNC_MINUTES); on by default. */
  @IsOptional() @IsBoolean() auto?: boolean;
}

export class LinkSettingsDto {
  @IsBoolean() auto!: boolean;
}

/** Images a browser may show inline; anything else downloads, so a file can't run as a page. */
const INLINE = /^image\/(png|jpeg|gif|webp|avif|bmp)$/;

/** Keeping a project's Docs in step with Confluence spaces, over the Jira connection. */
@Controller()
export class ConfluenceController {
  constructor(private readonly sync: ConfluenceSyncService) {}

  @Get('projects/:key/confluence/spaces')
  spaces(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.sync.spaces(ctx, key);
  }

  @Get('projects/:key/confluence/links')
  links(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.sync.links(ctx, key);
  }

  @Perm('administer')
  @Post('projects/:key/confluence/links')
  add(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: LinkSpacesDto) {
    return this.sync.add(ctx, key, dto);
  }

  @Perm('administer')
  @Post('projects/:key/confluence/sync')
  syncAll(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.sync.syncAll(ctx, key);
  }

  @Perm('administer')
  @Patch('projects/:key/confluence/links/:id')
  update(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string, @Body() dto: LinkSettingsDto) {
    return this.sync.update(ctx, key, id, dto);
  }

  @Perm('administer')
  @Post('projects/:key/confluence/links/:id/sync')
  start(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string) {
    return this.sync.sync(ctx, key, id);
  }

  @Perm('administer')
  @Delete('projects/:key/confluence/links/:id/sync')
  stop(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string) {
    return this.sync.stop(ctx, key, id);
  }

  @Perm('administer')
  @Delete('projects/:key/confluence/links/:id')
  unlink(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string) {
    return this.sync.unlink(ctx, key, id);
  }

  @Get('projects/:key/docs/:number/attachments')
  attachments(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('number') number: string) {
    return this.sync.attachments(ctx, key, number);
  }

  @Get('docs/files/:id')
  async file(@Ctx() ctx: RequestContext, @Param('id') id: string, @Res({ passthrough: true }) res: { set(h: Record<string, string>): void }) {
    const f = await this.sync.file(ctx, id);
    const inline = INLINE.test(f.mime);
    res.set({
      'content-type': inline ? f.mime : 'application/octet-stream',
      'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.file_name)}`,
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=86400',
    });
    return new StreamableFile(f.data);
  }
}

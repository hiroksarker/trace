import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, StreamableFile } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { ActivityService } from './activity.service.js';

export class ItemCommentDto {
  /** Markdown. Mention a person with `@[Name](user:ID)`. */
  @IsString() @Length(1, 20_000) body!: string;
  /** The comment this replies to. */
  @IsOptional() @IsUUID() parentId?: string;
}
export class EditCommentDto {
  @IsString() @Length(1, 20_000) body!: string;
}
export class ReactionDto {
  @IsString() @Length(1, 16) emoji!: string;
  @IsBoolean() on!: boolean;
}
export class LogWorkDto {
  /** Time spent, such as "2h 30m". */
  @IsString() @Length(1, 40) time!: string;
  @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, { message: 'workedOn must be a day, such as 2027-03-31' }) workedOn?: string;
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}
export class PinDto {
  @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) @Length(1, 60, { each: true }) fields!: string[];
}
export class FileQuery {
  @IsString() @Length(1, 1000) name!: string;
  @IsOptional() @IsString() @MaxLength(200) type?: string;
}

/** Shown in the browser; anything else downloads, so an uploaded page can't run as Trace. */
const INLINE = /^(image\/(png|jpeg|gif|webp|avif|bmp)|video\/(mp4|webm))$/;

/** A ticket's activity. Anyone who can see a ticket can comment on it and watch it, as in Jira. */
@Controller()
export class ActivityController {
  constructor(private readonly activity: ActivityService) {}

  @Get('items/:ref/activity')
  get(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.activity.get(ctx, ref);
  }

  @Perm('browse')
  @Post('items/:ref/comments')
  add(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: ItemCommentDto) {
    return this.activity.addComment(ctx, ref, dto);
  }

  @Perm('browse')
  @Patch('items/:ref/comments/:id')
  edit(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EditCommentDto) {
    return this.activity.editComment(ctx, ref, id, dto.body);
  }

  @Perm('browse')
  @Delete('items/:ref/comments/:id')
  remove(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.activity.removeComment(ctx, ref, id);
  }

  @Perm('browse')
  @Put('items/:ref/comments/:id/reactions')
  react(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReactionDto) {
    return this.activity.react(ctx, ref, id, dto.emoji, dto.on);
  }

  /** The file is the body, sent as application/octet-stream; its name and type are in the query. */
  @Perm('edit_items') @Post('items/:ref/attachments')
  attach(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Query() q: FileQuery, @Req() req: { body: unknown }) {
    return this.activity.addFile(ctx, ref, q.name, q.type, req.body);
  }

  @Get('items/:ref/attachments/:id')
  async file(
    @Ctx() ctx: RequestContext, @Param('ref') ref: string, @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: { set(h: Record<string, string>): void },
  ) {
    const f = await this.activity.file(ctx, ref, id);
    const inline = INLINE.test(f.mime);
    res.set({
      'content-type': inline ? f.mime : 'application/octet-stream',
      'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.file_name)}`,
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=86400',
    });
    return new StreamableFile(f.data);
  }

  @Perm('edit_items') @Delete('items/:ref/attachments/:id')
  removeFile(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.activity.removeFile(ctx, ref, id);
  }

  @Perm('edit_items') @Post('items/:ref/worklogs')
  log(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: LogWorkDto) {
    return this.activity.logWork(ctx, ref, dto);
  }

  @Perm('edit_items') @Delete('items/:ref/worklogs/:id')
  unlog(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.activity.removeWork(ctx, ref, id);
  }

  /** Sets back what one change in the history did. Needs what making that edit by hand needs. */
  @Perm('browse')
  @Post('items/:ref/history/:id/undo')
  @HttpCode(200)
  undo(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Param('id', ParseIntPipe) id: number) {
    return this.activity.undo(ctx, ref, String(id));
  }

  @Perm('browse')
  @Put('items/:ref/watch')
  watch(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.activity.watch(ctx, ref, true);
  }

  @Perm('browse')
  @Delete('items/:ref/watch')
  unwatch(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.activity.watch(ctx, ref, false);
  }

  /** The caller's own pinned fields on this project's tickets. */
  @Perm('browse')
  @Put('projects/:key/pinned-fields')
  pin(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: PinDto) {
    return this.activity.pin(ctx, key, dto.fields);
  }
}

import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsObject, ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf, IsBoolean,
} from 'class-validator';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { MAX_BODY, MAX_TITLE, PAGE_STATUSES, type PageStatus } from './docs.js';
import { DocsService } from './docs.service.js';
import type { PmNode } from './adf.js';
import { MAX_LIVE_BYTES } from './collab.js';

export class CreatePageDto {
  @IsString() @Length(1, MAX_TITLE) title!: string;
  @IsOptional() @IsString() @MaxLength(MAX_BODY) body?: string;
  @IsOptional() @IsString() @MaxLength(16) emoji?: string;
  /** The number of the page to put it under; leave out for the top level. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) parent?: number | null;
  /** A template id from GET /docs/templates, used when no body is given. */
  @IsOptional() @IsString() @Length(1, 40) template?: string;
  /** The release a template is about, such as "2.0". */
  @IsOptional() @IsString() @Length(1, 120) release?: string;
}

export class UpdatePageDto {
  @IsOptional() @IsString() @Length(1, MAX_TITLE) title?: string;
  @IsOptional() @IsString() @MaxLength(MAX_BODY) body?: string;
  /**
   * The editor's document (ProseMirror JSON), sent with the Markdown body it was written to. Leave
   * it out with a new body and the page becomes Markdown only; null says so outright.
   */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsObject() content?: PmNode | null;
  @IsOptional() @IsString() @MaxLength(16) emoji?: string;
  /** The version the edit started from; a 409 says someone saved since. */
  @IsOptional() @IsInt() @Min(1) baseVersion?: number;
  /** What changed, shown in the page history. */
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsOptional() @IsIn(PAGE_STATUSES) status?: PageStatus;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(/^\d{4}-\d{2}-\d{2}$/) verifiedUntil?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() ownerId?: string | null;
  /** Saved from the live editor: its shared draft is this version, so it stays. */
  @IsOptional() @IsBoolean() live?: boolean;
}

export class StartLiveDto {
  /** The editor's first copy of the page, as a Yjs update in base64. */
  @IsString() @MaxLength(Math.ceil(MAX_LIVE_BYTES / 3) * 4) @Matches(/^[A-Za-z0-9+/]*={0,2}$/) state!: string;
  /** The saved version it was made from. */
  @IsInt() @Min(1) version!: number;
}

export class MovePageDto {
  /** The new parent's number, or null for the top level. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) parent?: number | null;
  /** The sibling to go before; leave out for the end. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) before?: number | null;
}

export class CommentDto {
  @IsString() @Length(1, 10_000) body!: string;
  /** The passage the comment is about, for an inline comment. */
  @IsOptional() @IsString() @MaxLength(1000) quote?: string;
}

export class ResolveCommentDto {
  @IsBoolean() resolved!: boolean;
}

export class CreateItemsDto {
  @IsOptional() @IsIn(['story', 'task', 'bug']) type?: 'story' | 'task' | 'bug';
  /** The 0-based lines of the tasks to turn into items; all open tasks when left out. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsInt({ each: true }) lines?: number[];
  /** An epic or story to put the new items under, such as WEB-3. */
  @IsOptional() @IsString() @Length(3, 30) parentRef?: string;
  @IsOptional() @IsInt() @Min(1) baseVersion?: number;
}

export class ImportConfluenceDto {
  @IsString() @Length(10, 2000) url!: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) parent?: number | null;
}

export class DocSearchQuery {
  @IsString() @Length(0, 200) q!: string;
  /** One space (project key); all spaces the caller can browse when left out. */
  @IsOptional() @IsString() @Length(1, 10) project?: string;
}

export class VersionQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000) against?: number;
}

/** Docs across spaces: templates, search, and the pages that mention an item. */
@Controller()
export class DocsSearchController {
  constructor(private readonly docs: DocsService) {}

  @Get('docs/templates')
  templates() {
    return this.docs.templates();
  }

  @Get('docs/search')
  search(@Ctx() ctx: RequestContext, @Query() q: DocSearchQuery) {
    return this.docs.search(ctx, q.q, q.project);
  }

  @Get('items/:ref/docs')
  forItem(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.docs.forItem(ctx, ref);
  }
}

/** A project's docs space: a tree of pages, linked live to its work. */
@Controller('projects/:key/docs')
export class DocsController {
  constructor(private readonly docs: DocsService) {}

  @Get()
  tree(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.docs.tree(ctx, key);
  }

  @Get('recent')
  recent(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.docs.recent(ctx, key);
  }

  @Perm('edit_items') @Post()
  create(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CreatePageDto) {
    return this.docs.create(ctx, key, dto);
  }

  @Perm('edit_items') @Post('import/confluence')
  importConfluence(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: ImportConfluenceDto) {
    return this.docs.importConfluence(ctx, key, dto);
  }

  @Get(':number')
  get(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('number') number: string) {
    return this.docs.get(ctx, key, number);
  }

  @Perm('edit_items') @Patch(':number')
  update(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('number') number: string, @Body() dto: UpdatePageDto) {
    return this.docs.update(ctx, key, number, dto);
  }

  /** Starts the page's live draft for editing together, unless someone already did. */
  @Perm('edit_items') @Put(':number/live')
  startLive(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('number') number: string, @Body() dto: StartLiveDto) {
    return this.docs.startLive(ctx, key, number, dto);
  }

  @Perm('edit_items') @Post(':number/move')
  move(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('number') number: string, @Body() dto: MovePageDto) {
    return this.docs.move(ctx, key, number, dto);
  }

  @Perm('edit_items') @Delete(':number')
  remove(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('number') number: string) {
    return this.docs.remove(ctx, key, number);
  }

  @Get(':number/versions')
  versions(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('number') number: string) {
    return this.docs.versions(ctx, key, number);
  }

  @Get(':number/versions/:version')
  version(
    @Ctx() ctx: RequestContext, @Param('key') key: string, @Param('number') number: string,
    @Param('version', ParseIntPipe) version: number, @Query() q: VersionQuery,
  ) {
    return this.docs.version(ctx, key, number, version, q.against);
  }

  @Perm('edit_items') @Post(':number/versions/:version/restore')
  restore(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('number') number: string, @Param('version', ParseIntPipe) version: number) {
    return this.docs.restore(ctx, key, number, version);
  }

  @Get(':number/comments')
  comments(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('number') number: string) {
    return this.docs.comments(ctx, key, number);
  }

  /** Anyone who can read a page can comment on it, as in Confluence. */
  @Perm('browse')
  @Post(':number/comments')
  addComment(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('number') number: string, @Body() dto: CommentDto) {
    return this.docs.addComment(ctx, key, number, dto);
  }

  @Perm('browse')
  @Patch(':number/comments/:id')
  resolveComment(
    @Ctx() ctx: RequestContext, @Param('key') key: string, @Param('number') number: string, @Param('id') id: string,
    @Body() dto: ResolveCommentDto,
  ) {
    return this.docs.resolveComment(ctx, key, number, id, dto.resolved);
  }

  /** Turns the page's open tasks into work items: needs both editing and creating items. */
  @Perm(['edit_items', 'create_items'])
  @Post(':number/items')
  createItems(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('number') number: string, @Body() dto: CreateItemsDto) {
    return this.docs.createItems(ctx, key, number, dto);
  }
}

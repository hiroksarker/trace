import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { Ctx, type RequestContext } from '../common/context.js';
import { CodeService } from './code.service.js';

class SummarizeDto {
  /** Ask the workspace's model to write the summary; the risk level stays the rules'. */
  @IsOptional() @IsBoolean() useAi?: boolean;
}

class SuggestDto {
  /** Only these commits; all open ones (up to 20) when left out. */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) ids?: string[];
}

class LinkDto {
  @IsString() @Length(3, 30) ref!: string;
  /** Which suggestion the person took, kept in the item's history. */
  @IsOptional() @IsIn(['ai', 'rules']) via?: 'ai' | 'rules';
}

class UnlinkedQuery {
  @IsOptional() @IsIn(['true', 'false']) all?: string;
}

@Controller()
export class CodeController {
  constructor(private readonly code: CodeService) {}

  @Perm('browse')
  @Post('items/:ref/code-summary')
  summarize(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: SummarizeDto) {
    return this.code.summarize(ctx, ref, dto.useAi ?? false);
  }

  @Get('items/:ref/code-summary')
  latest(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.code.latest(ctx, ref);
  }

  /** Commits that named no item but most likely belong to this one. */
  @Get('items/:ref/suggested-commits')
  suggested(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.code.suggestedFor(ctx, ref);
  }

  @Get('projects/:key/unlinked-commits')
  unlinked(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: UnlinkedQuery) {
    return this.code.unlinked(ctx, key, q.all === 'true');
  }

  @Perm('browse')
  @Post('projects/:key/unlinked-commits/suggest')
  @HttpCode(200)
  suggest(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: SuggestDto) {
    return this.code.suggestWithAi(ctx, key, dto.ids);
  }

  @Post('unlinked-commits/:id/link')
  @HttpCode(200)
  link(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: LinkDto) {
    return this.code.link(ctx, id, dto.ref, dto.via);
  }

  @Post('unlinked-commits/:id/ignore')
  @HttpCode(200)
  ignore(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.code.ignore(ctx, id);
  }
}

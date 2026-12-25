import { Body, Controller, Delete, Get, Param, Post, Put } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsString, Length, Min } from 'class-validator';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { DocsHomeService, MAX_SUMMARIES } from './home.service.js';

export class StarSpaceDto {
  @IsBoolean() on!: boolean;
}

export class ShortcutDto {
  @IsString() @Length(0, 120) title!: string;
  @IsString() @Length(1, 2000) url!: string;
}

export class SummariesDto {
  @IsArray() @ArrayMaxSize(MAX_SUMMARIES) @IsInt({ each: true }) @Min(1, { each: true }) numbers!: number[];
}

/**
 * Docs home (For you) and each space's home. Registered before DocsController so that
 * `home` and `spaces/…` are not read as page numbers.
 */
@Controller('projects/:key/docs')
export class DocsHomeController {
  constructor(private readonly home: DocsHomeService) {}

  @Get('home')
  forYou(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.home.home(ctx, key);
  }

  @Get('spaces/:space')
  space(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('space') space: string) {
    return this.home.space(ctx, key, space);
  }

  /** Starring is the caller's own view, so anyone who can read the space may do it. */
  @Perm('browse')
  @Put('spaces/:space/star')
  star(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('space') space: string, @Body() dto: StarSpaceDto) {
    return this.home.star(ctx, key, space, dto.on);
  }

  @Perm('edit_items') @Post('spaces/:space/shortcuts')
  addShortcut(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('space') space: string, @Body() dto: ShortcutDto) {
    return this.home.addShortcut(ctx, key, space, dto);
  }

  @Perm('edit_items') @Delete('spaces/:space/shortcuts/:id')
  removeShortcut(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('space') space: string, @Param('id') id: string) {
    return this.home.removeShortcut(ctx, key, space, id);
  }

  /** Reading summaries writes a cache, not the page, so readers may ask for them. */
  @Perm('browse')
  @Post('summaries')
  summaries(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: SummariesDto) {
    return this.home.summaries(ctx, key, dto.numbers);
  }
}

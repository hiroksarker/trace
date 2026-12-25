import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { Ctx, type RequestContext } from '../common/context.js';
import { DashboardService } from './dashboard.service.js';
import { SearchService } from './search.service.js';

class SearchQuery {
  /** A TQL query, such as `type = bug AND status != done ORDER BY priority DESC`. */
  @IsOptional() @IsString() @Length(0, 2000) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
}

class SaveQueryDto {
  @IsString() @Length(1, 100) name!: string;
  @IsString() @Length(1, 2000) query!: string;
  @IsOptional() @IsBoolean() shared?: boolean;
}

@Controller()
export class QueryController {
  constructor(
    private readonly search: SearchService,
    private readonly dashboards: DashboardService,
  ) {}

  @Get('search')
  find(@Ctx() ctx: RequestContext, @Query() q: SearchQuery) {
    return this.search.search(ctx, q.q ?? '', q.limit);
  }

  @Get('queries')
  saved(@Ctx() ctx: RequestContext) {
    return this.search.listSaved(ctx);
  }

  @Post('queries')
  save(@Ctx() ctx: RequestContext, @Body() dto: SaveQueryDto) {
    return this.search.save(ctx, dto.name, dto.query, dto.shared);
  }

  @Delete('queries/:id')
  remove(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.search.deleteSaved(ctx, id);
  }

  @Get('projects/:key/dashboard')
  dashboard(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query('assignee') assignee?: string) {
    return this.dashboards.project(ctx, key, assignee);
  }
}

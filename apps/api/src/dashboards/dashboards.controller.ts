import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { IsArray, IsBoolean, IsDefined, IsOptional, IsString, Length } from 'class-validator';
import { Ctx, type RequestContext } from '../common/context.js';
import { DashboardsService } from './dashboards.service.js';

class DashboardDto {
  @IsString() @Length(1, 80) name!: string;
  /** Shared dashboards are visible to everyone in the workspace. */
  @IsOptional() @IsBoolean() shared?: boolean;
  /** Checked against the widget schema in widgets.ts. */
  @IsArray() widgets!: unknown[];
}

class PreviewDto {
  @IsDefined() widget!: unknown;
}

@Controller('dashboards')
export class DashboardsController {
  constructor(private readonly dashboards: DashboardsService) {}

  @Get()
  list(@Ctx() ctx: RequestContext) {
    return this.dashboards.list(ctx);
  }

  @Post()
  create(@Ctx() ctx: RequestContext, @Body() dto: DashboardDto) {
    return this.dashboards.create(ctx, dto);
  }

  /** Reads data for one widget that is not saved yet, for the builder. */
  @Post('preview')
  @HttpCode(200)
  preview(@Ctx() ctx: RequestContext, @Body() dto: PreviewDto) {
    return this.dashboards.preview(ctx, dto.widget);
  }

  @Get(':id')
  get(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.dashboards.get(ctx, id);
  }

  @Put(':id')
  update(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: DashboardDto) {
    return this.dashboards.update(ctx, id, dto);
  }

  @Delete(':id')
  remove(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.dashboards.remove(ctx, id);
  }
}

import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, Length } from 'class-validator';
import { MinRole, PeopleOnly } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { AppsService } from './apps.service.js';

export class InstallAppDto {
  @IsString() @Length(2, 41) appId!: string;
  @IsOptional() @IsString() @Length(0, 80) name?: string;
  @IsString() @Length(8, 2000) url!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) events?: string[];
  /** Project keys; leave out for every project. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) projects?: string[];
}

export class UpdateInstallDto {
  @IsOptional() @IsString() @Length(0, 80) name?: string;
  @IsOptional() @IsString() @Length(8, 2000) url?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) events?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) projects?: string[];
  @IsOptional() @IsBoolean() enabled?: boolean;
}

@Controller('apps')
export class AppsController {
  constructor(private readonly apps: AppsService) {}

  /** The marketplace catalog with this workspace's installs and builtin status. */
  @Get()
  list(@Ctx() ctx: RequestContext) {
    return this.apps.list(ctx);
  }

  @Get('installs')
  installs(@Ctx() ctx: RequestContext, @Query('app') app?: string) {
    return this.apps.installs(ctx, app);
  }

  @PeopleOnly() @Post('installs')
  @MinRole('admin')
  install(@Ctx() ctx: RequestContext, @Body() dto: InstallAppDto) {
    return this.apps.install(ctx, dto);
  }

  @PeopleOnly() @Patch('installs/:id')
  @MinRole('admin')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateInstallDto) {
    return this.apps.update(ctx, id, dto);
  }

  @PeopleOnly() @Delete('installs/:id')
  @MinRole('admin')
  remove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.apps.remove(ctx, id);
  }

  @PeopleOnly() @Post('installs/:id/test')
  @MinRole('admin')
  test(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.apps.test(ctx, id);
  }

  @Get('installs/:id/deliveries')
  @MinRole('admin')
  deliveries(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('limit') limit?: string) {
    return this.apps.deliveries(ctx, id, Number(limit) || 50);
  }

  @PeopleOnly() @Post('deliveries/:id/retry')
  @MinRole('admin')
  retry(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.apps.retry(ctx, id);
  }
}

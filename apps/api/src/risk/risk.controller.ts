import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Perm, ProjectFrom } from '../access/permissions.js';
import { IsBoolean, IsOptional, IsUUID } from 'class-validator';
import { Ctx, type RequestContext } from '../common/context.js';
import { RiskService } from './risk.service.js';

class GapsQuery {
  @IsOptional() @IsUUID() releaseId?: string;
}

class BriefDto {
  /** Ask the workspace's model to write the brief; the verdict stays the rules'. */
  @IsOptional() @IsBoolean() useAi?: boolean;
}

@Controller()
export class RiskController {
  constructor(private readonly risk: RiskService) {}

  @Get('projects/:key/coverage-gaps')
  gaps(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: GapsQuery) {
    return this.risk.gaps(ctx, key, q.releaseId);
  }

  @ProjectFrom('release') @Perm('manage_releases')
  @Post('releases/:id/brief')
  write(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: BriefDto) {
    return this.risk.writeBrief(ctx, id, dto.useAi ?? false);
  }

  @ProjectFrom('release')
  @Get('releases/:id/brief')
  latest(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.risk.latestBrief(ctx, id);
  }
}

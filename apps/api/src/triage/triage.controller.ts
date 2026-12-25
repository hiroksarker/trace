import { Body, Controller, Get, Param, ParseIntPipe, Post } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { FileGroupDto, TriageDto } from './triage.dto.js';
import { TriageService } from './triage.service.js';

@Controller()
export class TriageController {
  constructor(private readonly triage: TriageService) {}

  @Get('projects/:key/runs')
  runs(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.triage.listRuns(ctx, key);
  }

  @Perm('execute_tests')
  @Post('runs/:ref/triage')
  run(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: TriageDto) {
    return this.triage.triage(ctx, ref, dto.useAi ?? false);
  }

  @Get('runs/:ref/triage')
  get(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.triage.get(ctx, ref);
  }

  @Perm(['execute_tests', 'create_items'])
  @Post('runs/:ref/triage/groups/:id/file')
  file(
    @Ctx() ctx: RequestContext,
    @Param('ref') ref: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: FileGroupDto,
  ) {
    return this.triage.fileGroup(ctx, ref, id, dto);
  }
}

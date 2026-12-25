import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { IsArray, IsIn, IsObject, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { AiQualityService } from './ai-quality.service.js';

class ImportEvalDto {
  @IsOptional() @IsString() @Length(1, 200) name?: string;
  @IsOptional() @IsString() @Length(1, 200) agent?: string;
  @IsOptional() @IsString() @Length(1, 200) model?: string;
  @IsOptional() @IsUUID() releaseId?: string;
  /** qa_agent's `qa_ai_eval.py metrics --out` file, or `{ trials: [...] }`. Checked against its schema. */
  @IsObject() evaluation!: Record<string, unknown>;
}

class DecisionDto {
  @IsIn(['approved', 'rejected']) decision!: 'approved' | 'rejected';
  @IsOptional() @IsString() @Length(0, 2000) note?: string;
}

class GateDto {
  @IsArray() checks!: unknown[];
}

@Controller()
export class AiQualityController {
  constructor(private readonly quality: AiQualityService) {}

  @Get('projects/:key/ai-evals')
  list(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.quality.list(ctx, key);
  }

  @Get('projects/:key/ai-evals/:id')
  get(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.quality.get(ctx, key, id);
  }

  @Perm('manage_runs')
  @Post('projects/:key/ai-evals')
  import(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: ImportEvalDto) {
    return this.quality.import(ctx, key, dto);
  }

  @Perm('approve_tests')
  @Post('projects/:key/ai-evals/:id/decision')
  decide(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: DecisionDto) {
    return this.quality.decide(ctx, key, id, dto.decision, dto.note);
  }

  @Perm('administer')
  @Put('projects/:key/ai-gate')
  setGate(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: GateDto) {
    return this.quality.setGate(ctx, key, dto.checks);
  }

  @Perm('administer')
  @Delete('projects/:key/ai-gate')
  resetGate(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.quality.resetGate(ctx, key);
  }
}

import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, Length, ValidateNested } from 'class-validator';
import { CHECKS, type Check, type CheckOptions } from './transitions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { STATUSES } from '../work-items/work-items.dto.js';
import { MAX_STATES, WorkflowService, type Stage } from './workflow.service.js';

export class StateDto {
  @IsOptional() @IsUUID() id?: string;
  @IsString() @Length(1, 60) name!: string;
  @IsIn(STATUSES) stage!: Stage;
  /** Issue type ids or names that use the status; empty for every type. */
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) itemTypes?: string[];
  /** A side status: open from any status, and the item can go back where it came from. */
  @IsOptional() @IsBoolean() side?: boolean;
}

export class SetWorkflowDto {
  @ValidateNested({ each: true }) @Type(() => StateDto) @ArrayMinSize(1) @ArrayMaxSize(MAX_STATES) states!: StateDto[];
  /** Removed status id -> the status (id or name) its items move to. */
  @IsOptional() @IsObject() moves?: Record<string, string>;
}

export class TransitionDto {
  @IsUUID() from!: string;
  @IsUUID() to!: string;
  /** Only items with one of these labels may take this move, such as "Internal". */
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @Length(1, 100, { each: true }) labels?: string[];
  /** Only items of these issue types (ids) may take this move. */
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsUUID('all', { each: true }) itemTypes?: string[];
  /** Only people in these project roles (ids) may take this move. */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) roles?: string[];
}

export class StateRuleDto {
  @IsArray() @IsUUID('all', { each: true }) roles!: string[];
  @IsArray() @IsIn(Object.keys(CHECKS), { each: true }) checks!: Check[];
  /** Settings for the checks: subtaskTypes, skipTitles, links, fields, checklists. */
  @IsOptional() @IsObject() options?: CheckOptions;
}

export class SetTransitionsDto {
  @IsBoolean() enforced!: boolean;
  @ValidateNested({ each: true }) @Type(() => TransitionDto) @ArrayMaxSize(MAX_STATES * MAX_STATES) transitions!: TransitionDto[];
  /** Status id -> who may move items into it and what must be true first. */
  @IsOptional() @IsObject() rules?: Record<string, StateRuleDto>;
}

/** A project's own statuses (its workflow), in board order. */
@Controller('projects/:key/workflow')
export class WorkflowController {
  constructor(private readonly workflow: WorkflowService) {}

  @Get()
  get(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.workflow.get(ctx, key);
  }

  @Get('transitions')
  transitions(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.workflow.transitions(ctx, key);
  }

  @Perm('administer')
  @Put('transitions')
  setTransitions(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: SetTransitionsDto) {
    return this.workflow.setTransitions(ctx, key, dto);
  }

  @Perm('administer')
  @Put()
  set(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: SetWorkflowDto) {
    return this.workflow.set(ctx, key, dto);
  }
}

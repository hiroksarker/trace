import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, Length, ValidateNested } from 'class-validator';
import { Ctx, type RequestContext } from '../common/context.js';
import { ITEM_TYPES } from '../work-items/work-items.dto.js';
import { IssueTypesService, MAX_ISSUE_TYPES, type Base } from './issue-types.service.js';

export class IssueTypeDto {
  @IsOptional() @IsUUID() id?: string;
  @IsString() @Length(1, 60) name!: string;
  @IsIn(ITEM_TYPES) base!: Base;
  @IsOptional() @IsBoolean() subtask?: boolean;
  /** An epic type that sits above epics, such as Initiative. */
  @IsOptional() @IsBoolean() top?: boolean;
}

export class SetIssueTypesDto {
  @ValidateNested({ each: true }) @Type(() => IssueTypeDto) @ArrayMinSize(1) @ArrayMaxSize(MAX_ISSUE_TYPES) types!: IssueTypeDto[];
  /** Removed type id -> the type (id or name) its items move to. */
  @IsOptional() @IsObject() moves?: Record<string, string>;
}

/** A project's own issue types (QA Subtask, Customer Ask), in order. */
@Controller('projects/:key/issue-types')
export class IssueTypesController {
  constructor(private readonly issueTypes: IssueTypesService) {}

  @Get()
  get(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.issueTypes.get(ctx, key);
  }

  @Perm('administer')
  @Put()
  set(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: SetIssueTypesDto) {
    return this.issueTypes.set(ctx, key, dto);
  }
}

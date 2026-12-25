import { Body, Controller, Delete, Get, Param, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { type FormField, PLACES, type Place } from './create-form.js';
import { CreateFormService } from './create-form.service.js';
import { FIELD_KINDS, MAX_CHECKLISTS, MAX_FIELDS, MAX_OPTIONS, WorkRulesService, type FieldKind } from './work-rules.service.js';

export class WorkSettingsDto {
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @Length(1, 60, { each: true }) resolutions?: string[];
  /** Most items in progress or review per person; null for no limit. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(99) personWipLimit?: number | null;
  /** Status ids or names that count as complete in sprints, such as "UAT Complete". */
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) sprintDoneStates?: string[];
}

export class FieldDto {
  @IsOptional() @IsUUID() id?: string;
  @IsString() @Length(1, 60) name!: string;
  @IsIn(FIELD_KINDS) kind!: FieldKind;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_OPTIONS) @IsString({ each: true }) options?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) itemTypes?: string[];
}

export class SetFieldsDto {
  @ValidateNested({ each: true }) @Type(() => FieldDto) @ArrayMaxSize(MAX_FIELDS) fields!: FieldDto[];
}

export class FormFieldDto {
  /** A built-in field's name, such as "components", or a custom field's id. */
  @IsString() @Length(1, 40) id!: string;
  @IsIn(PLACES) place!: Place;
  @IsBoolean() required!: boolean;
  /** What the field starts with: a choice, several, text, a number or a day. */
  @IsOptional() default?: FormField['default'];
}

export class SetCreateFormDto {
  @ValidateNested({ each: true }) @Type(() => FormFieldDto) @ArrayMaxSize(MAX_FIELDS + 30) fields!: FormFieldDto[];
}

export class ChecklistDto {
  @IsOptional() @IsUUID() id?: string;
  @IsString() @Length(1, 60) name!: string;
  @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) items!: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) itemTypes?: string[];
}

export class SetChecklistsDto {
  @ValidateNested({ each: true }) @Type(() => ChecklistDto) @ArrayMaxSize(MAX_CHECKLISTS) checklists!: ChecklistDto[];
}

export class TickDto {
  /** The checklist, by id or name. */
  @IsString() @Length(1, 60) checklist!: string;
  @IsString() @Length(1, 300) text!: string;
  @IsBoolean() done!: boolean;
}

export class FlowQuery {
  @IsOptional() @IsString() @Length(0, 2000) query?: string;
  @IsOptional() @Matches(/^[0-9]{1,3}$/) days?: string;
}

/** Resolutions, custom fields, checklists, WIP limits, sprint-complete statuses and the flow report. */
@Controller()
export class WorkRulesController {
  constructor(
    private readonly rules: WorkRulesService,
    private readonly forms: CreateFormService,
  ) {}

  @Get('projects/:key/work-settings')
  settings(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.rules.settings(ctx, key);
  }

  @Perm('administer')
  @Put('projects/:key/work-settings')
  setSettings(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: WorkSettingsDto) {
    return this.rules.setSettings(ctx, key, dto);
  }

  @Get('projects/:key/fields')
  fields(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.rules.fields(ctx, key);
  }

  @Perm('administer')
  @Put('projects/:key/fields')
  setFields(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: SetFieldsDto) {
    return this.rules.setFields(ctx, key, dto.fields);
  }

  /** What the Create window asks for, per issue type. */
  @Get('projects/:key/create-forms')
  createForms(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.forms.get(ctx, key);
  }

  @Perm('administer')
  @Put('projects/:key/create-forms/:type')
  setCreateForm(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('type') type: string, @Body() dto: SetCreateFormDto) {
    return this.forms.set(ctx, key, type, dto.fields);
  }

  @Perm('administer')
  @Delete('projects/:key/create-forms/:type')
  resetCreateForm(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('type') type: string) {
    return this.forms.reset(ctx, key, type);
  }

  @Get('projects/:key/checklists')
  checklists(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.rules.checklists(ctx, key);
  }

  @Perm('administer')
  @Put('projects/:key/checklists')
  setChecklists(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: SetChecklistsDto) {
    return this.rules.setChecklists(ctx, key, dto.checklists);
  }

  @Perm('edit_items')
  @Put('items/:ref/checks')
  tick(@Ctx() ctx: RequestContext, @Param('ref') ref: string, @Body() dto: TickDto) {
    return this.rules.tick(ctx, ref, dto);
  }

  @Get('projects/:key/wip')
  wip(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.rules.wip(ctx, key);
  }

  @Get('projects/:key/flow')
  flow(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: FlowQuery) {
    return this.rules.flowReport(ctx, key, { query: q.query, days: q.days ? Number(q.days) : undefined });
  }
}

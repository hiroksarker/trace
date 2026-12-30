import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, Length, Matches, ValidateNested } from 'class-validator';

export class PlanStepDto {
  @IsIn(['do', 'check']) kind!: 'do' | 'check';
  @IsString() @Length(1, 1000) text!: string;
  /** The line of the code it comes from. */
  @IsOptional() @IsString() @Length(1, 600) at?: string;
}

export class ChangePlanTestDto {
  @IsOptional() @IsString() @Length(1, 300) @Matches(/\S/) title?: string;
  @IsOptional() @IsString() @Length(0, 1000) goal?: string;
  @IsOptional() @IsString() @Length(1, 100) @Matches(/\S/) useCase?: string;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => PlanStepDto) steps?: PlanStepDto[];
  /** Not part of the plan. Reading the code again leaves it out too. */
  @IsOptional() @IsBoolean() leftOut?: boolean;
}

export class RunPlanDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID(undefined, { each: true }) ids!: string[];
  /** Where the app runs. One of the two. */
  @IsOptional() @IsString() @Length(1, 500) @Matches(/^https?:\/\//) baseUrl?: string;
  @IsOptional() @IsUUID() environmentId?: string;
}

export class CodeMapDto {
  /** What the runner read in the code. */
  @IsOptional() @IsObject() map?: object;
  /** Nothing could be read, and why. */
  @IsOptional() @IsString() @Length(1, 500) error?: string;
}

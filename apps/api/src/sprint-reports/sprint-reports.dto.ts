import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { COLUMNS, SECTIONS, type ColumnId, type SectionId } from './report.js';

const orNull = ValidateIf((_, v) => v !== null && v !== undefined);

export class TeamDto {
  /** Needed for a new team. */
  @IsOptional() @IsString() @Length(1, 60) name?: string;
  /** The people whose work is the team's, by user id. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID(undefined, { each: true }) members?: string[];
  /** Whether a person's work is what they are assigned, or what they test. */
  @IsOptional() @IsIn(['assignee', 'qa']) matchBy?: 'assignee' | 'qa';
  /** TQL for more work that is the team's, such as `component = Payments`; '' for none. */
  @IsOptional() @IsString() @Length(0, 2000) query?: string;
  /** Points it can take in a sprint; null uses its velocity. */
  @orNull @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(9999) capacity?: number | null;
  /** Holds back the target share of capacity for production bugs and unplanned work. */
  @IsOptional() @IsBoolean() setAside?: boolean;
}

export class SectionDto {
  @IsIn(SECTIONS) id!: SectionId;
  @IsBoolean() on!: boolean;
}

export class ReportSettingsDto {
  @IsOptional() @IsArray() @ArrayMaxSize(SECTIONS.length) @ValidateNested({ each: true }) @Type(() => SectionDto) sections?: SectionDto[];
  @IsOptional() @IsArray() @ArrayUnique() @IsIn(COLUMNS, { each: true }) columns?: ColumnId[];
  @IsOptional() @IsInt() @Min(1) @Max(6) velocityWindow?: number;
  @IsOptional() @IsString() @Length(0, 2000) bugQuery?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) bugTarget?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) unplannedTarget?: number;
}

export class SprintTeamDto {
  /** The team's capacity in this sprint; null goes back to its usual one. */
  @orNull @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(9999) capacity?: number | null;
  @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}

export class SprintReportQuery {
  /** The sprint's id. Without it: the running sprint, else the next, else the last. */
  @IsOptional() @IsUUID() sprint?: string;
}

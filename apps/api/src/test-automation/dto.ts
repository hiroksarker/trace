import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUrl, IsUUID, Length, Matches, Max, Min,
} from 'class-validator';

export class SuiteDto {
  @IsString() @Length(1, 100) @Matches(/\S/) name!: string;
  @IsOptional() @IsString() @Length(0, 1000) description?: string;
  /** Every case with this tag, now and later. */
  @IsOptional() @IsString() @Length(0, 100) tag?: string | null;
  /** Cases picked by hand, such as `["WEB-TC-4"]`. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) caseRefs?: string[];
  @IsOptional() @IsUUID() environmentId?: string | null;
  /** Find a renamed button or field again, and ask a person about it. On unless turned off. */
  @IsOptional() @IsBoolean() heal?: boolean;
  /** A case that signs in, such as `WEB-TC-1`: followed once in each run, and every other test starts signed in. */
  @IsOptional() @IsString() @Length(1, 30) firstCaseRef?: string | null;
}

export class RunSuiteDto {
  /** Another environment than the suite's own. */
  @IsOptional() @IsUUID() environmentId?: string;
  @IsOptional() @IsString() @Length(1, 200) name?: string;
}

const DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;

export class ScheduleDto {
  @IsUUID() suiteId!: string;
  @IsIn(['hour', 'day', 'week', 'month']) every!: 'hour' | 'day' | 'week' | 'month';
  /** Every how many hours, days or months. */
  @IsOptional() @IsInt() @Min(1) @Max(31) step?: number;
  /** "09:00", in the schedule's time zone. */
  @IsOptional() @Matches(/^(?:[01]\d|2[0-3]):[0-5]\d$/) atTime?: string;
  /** For `week`: 0 is Sunday. */
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) weekdays?: number[];
  /** For `month`: 1 to 28, or 0 for the last day. */
  @IsOptional() @IsInt() @Min(0) @Max(28) monthDay?: number;
  @IsString() @Length(1, 60) timezone!: string;
  @IsOptional() @Matches(DATE) startsOn?: string;
  @IsOptional() @Matches(DATE) endsOn?: string | null;
}

export class ExploreDto {
  @IsOptional() @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true }) baseUrl?: string;
  @IsOptional() @IsUUID() environmentId?: string;
  @IsOptional() @IsString() @Length(1, 500) @Matches(/^\/(?!\/)/) startPath?: string;
  @IsOptional() @IsInt() @Min(1) @Max(50) maxPages?: number;
  /** What to pay attention to, for the drafts a model writes. */
  @IsOptional() @IsString() @Length(0, 1000) goal?: string;
  /** A case to follow first, such as signing in. */
  @IsOptional() @IsString() @Length(1, 30) firstCaseRef?: string;
}

export class DecideDraftsDto {
  @IsArray() @ArrayMaxSize(200) @IsUUID(undefined, { each: true }) ids!: string[];
  /** Put the accepted cases in this suite too. */
  @IsOptional() @IsUUID() suiteId?: string;
}

export class ClaimExplorationDto {
  @IsOptional() @IsString() @Length(1, 60) runner?: string;
}

/** What the runner saw. Pages and problems are checked with the schemas in drafts.ts. */
export class ExplorationResultDto {
  @IsOptional() @IsArray() @ArrayMaxSize(50) @Type(() => Object) pages?: object[];
  @IsOptional() @IsArray() @ArrayMaxSize(100) @Type(() => Object) problems?: object[];
  /** Pages with links that were not opened, because enough others were. */
  @IsOptional() @IsInt() @Min(0) left?: number;
  @IsOptional() @IsString() @Length(1, 2000) error?: string;
}

/** One page, while the runner still walks. */
export class SeenPageDto {
  @IsObject() page!: object;
}

export class AnswerDraftDto {
  /** Text the page should show at the end of the test. */
  @IsString() @Length(1, 200) @Matches(/\S/) sees!: string;
}

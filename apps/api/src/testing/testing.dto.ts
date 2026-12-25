import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsInt,
  Max,
  Min,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  ValidateNested,
  Matches,
} from 'class-validator';
import { SEVERITIES } from '../work-items/work-items.dto.js';
import { CASE_PRIORITIES, CASE_TEMPLATES, CASE_TYPES } from './authoring.js';
import { MAX_COLUMNS, MAX_ROWS } from './case-data.js';

/** TestRail's statuses (Passed, Blocked, Retest, Failed, Untested), plus Skipped for CI. */
export const RESULT_STATUSES = ['untested', 'passed', 'failed', 'blocked', 'retest', 'skipped'] as const;

export class TestStepDto {
  @IsString() @Length(1, 2000) action!: string;
  @IsOptional() @IsString() expected?: string;
  /** Test data for this step, as Zephyr has: a card number, a user, a file. */
  @IsOptional() @IsString() @Length(0, 2000) data?: string;
  /** Set on steps that come from a shared set: its id, and the step's place in it. The set's own words are what is saved. */
  @IsOptional() @IsUUID() shared?: string;
  @IsOptional() @IsInt() @Min(0) @Max(200) part?: number;
}

/** Test data: the case's steps repeat for every row, with `{column}` in them replaced by the row's value. */
export class DataTableDto {
  @IsArray() @ArrayMaxSize(MAX_COLUMNS) @IsString({ each: true }) @Length(0, 40, { each: true }) columns!: string[];
  @IsArray() @ArrayMaxSize(MAX_ROWS) @IsArray({ each: true }) rows!: string[][];
}

export class SharedStepsDto {
  @IsString() @Length(1, 200) title!: string;
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => TestStepDto) steps!: TestStepDto[];
}

export class RowResultDto {
  @IsIn(RESULT_STATUSES) status!: (typeof RESULT_STATUSES)[number];
  @IsOptional() @IsString() @Length(0, 4000) message?: string;
}

/** TestRail/Zephyr fields shared by creating and editing a case. */
class CaseFieldsDto {
  /** `steps`: separate steps, each with an expected result. `text`: one block of steps and one expected result. */
  @IsOptional() @IsIn(CASE_TEMPLATES) template?: (typeof CASE_TEMPLATES)[number];
  @IsOptional() @IsIn(CASE_TYPES) type?: (typeof CASE_TYPES)[number];
  @IsOptional() @IsIn(CASE_PRIORITIES) priority?: (typeof CASE_PRIORITIES)[number];
  /** Such as "30m", "1h 15m" or "45" (minutes); "" clears. */
  @IsOptional() @IsString() @Length(0, 20) estimate?: string;
  /** What the case proves, as Zephyr's objective. */
  @IsOptional() @IsString() @Length(0, 4000) objective?: string;
  @IsOptional() @IsString() @Length(0, 20000) stepsText?: string;
  @IsOptional() @IsString() @Length(0, 20000) expectedText?: string;
  /** Rows of test data to repeat the steps for; null removes them. */
  @IsOptional() @ValidateNested() @Type(() => DataTableDto) dataTable?: DataTableDto | null;
}

export class CreateTestCaseDto extends CaseFieldsDto {
  @IsString() @Length(1, 300) title!: string;
  @IsOptional() @IsString() preconditions?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => TestStepDto)
  steps?: TestStepDto[];
  /** Name the automated test reports under, such as `checkout.spec.ts > pays by card`. */
  @IsOptional() @IsString() automationKey?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];
  /** The feature folder, such as "Checkout > Payments". */
  @IsOptional() @IsString() @Length(0, 300) feature?: string;
  /** Stories or epics this case tests, such as `["WEB-3"]`. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) itemRefs?: string[];
}

export class UpdateTestCaseDto extends CaseFieldsDto {
  @IsOptional() @IsString() @Length(1, 300) title?: string;
  @IsOptional() @IsString() preconditions?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => TestStepDto)
  steps?: TestStepDto[];
  @IsOptional() @IsString() @Length(0, 300) feature?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];
}

export class MapCaseDto {
  /** The story or epic, such as WEB-3. */
  @IsString() @Length(3, 30) ref!: string;
}

export class CreateRunDto {
  @IsString() @Length(1, 200) name!: string;
  @IsOptional() @IsUUID() releaseId?: string;
  @IsOptional() @IsUUID() sprintId?: string;
  /** Explicit cases to include, such as `["WEB-TC-1", "WEB-TC-2"]`. */
  @IsOptional() @IsArray() @IsString({ each: true }) caseRefs?: string[];
  /**
   * `sprint` or `release`: include every case that covers an acceptance
   * criterion of a story in that sprint or release.
   */
  @IsOptional() @IsIn(['sprint', 'release', 'all', 'feature', 'item']) scope?: 'sprint' | 'release' | 'all' | 'feature' | 'item';
  /** scope `feature`: every case in this folder and the folders under it. */
  @IsOptional() @IsString() @Length(1, 300) feature?: string;
  /** scope `item`: every case mapped to this story or epic (and an epic's stories). */
  @IsOptional() @IsString() itemRef?: string;
  @IsOptional() @IsString() @Length(0, 4000) description?: string;
  /** Assign every test in the new run to this person (a member's id). */
  @IsOptional() @IsUUID() assignTo?: string;
}

export class AssignDto {
  /** The person to assign to, or null to unassign. */
  @IsOptional() @IsUUID() userId?: string | null;
  /** Tests to assign; with none, every test in the run that is still untested. */
  @IsOptional() @IsArray() @IsString({ each: true }) caseRefs?: string[];
}

export class EvidenceDto {
  @IsIn(['screenshot', 'log', 'video', 'link']) kind!: string;
  @IsString() url!: string;
}

export class RecordResultDto {
  @IsString() caseRef!: string;
  @IsIn(RESULT_STATUSES) status!: (typeof RESULT_STATUSES)[number];
  /** The tester's comment. */
  @IsOptional() @IsString() message?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => EvidenceDto) evidence?: EvidenceDto[];
  /** Time spent, as TestRail's "Elapsed". */
  @IsOptional() @IsInt() @Min(0) @Max(7 * 24 * 3600 * 1000) durationMs?: number;
  /** One of the project's own result statuses; the result then counts as the status it is based on. */
  @IsOptional() @IsUUID() customStatusId?: string;
}

export class FileDefectDto {
  @IsOptional() @IsString() @Length(1, 300) title?: string;
  @IsOptional() @IsIn(SEVERITIES) severity?: (typeof SEVERITIES)[number];
}

export class SavePlanDto {
  @IsOptional() @IsString() @Length(0, 5000) scope?: string;
  @IsOptional() @IsString() @Length(0, 5000) approach?: string;
  @IsOptional() @IsString() @Length(0, 5000) environments?: string;
  @IsOptional() @IsString() @Length(0, 5000) entry_criteria?: string;
  @IsOptional() @IsString() @Length(0, 5000) exit_criteria?: string;
  @IsOptional() @IsString() @Length(0, 5000) out_of_scope?: string;
}

export class SignOffDto {
  /** What the person checked before signing off. */
  @IsString() @Length(1, 2000) note!: string;
}

export class CreateCharterDto {
  @IsString() @Length(1, 40) kind!: string;
  /** The story the session explores, such as WEB-3. */
  @IsOptional() @IsString() @Length(3, 30) itemRef?: string;
  @IsOptional() @IsString() releaseId?: string;
  @IsOptional() @IsString() testerId?: string;
  @IsOptional() @IsString() @Length(1, 300) title?: string;
}

export class UpdateCharterDto {
  @IsOptional() @IsIn(['in_progress', 'done']) status?: string;
  @IsOptional() @IsString() @Length(0, 20000) notes?: string;
  @IsOptional() @IsString() testerId?: string | null;
}

export class ReviewDto {
  /** Why it was sent back, or a note on the approval. */
  @IsOptional() @IsString() @Length(0, 2000) note?: string;
}

export class CaseRulesDto {
  @IsOptional() @IsBoolean() enforced?: boolean;
  @IsOptional() @IsBoolean() everyStepExpected?: boolean;
  @IsOptional() @IsBoolean() requireReference?: boolean;
  @IsOptional() @IsBoolean() requireReview?: boolean;
  @IsOptional() @IsBoolean() approvedOnlyInRuns?: boolean;
  @IsOptional() @IsBoolean() separateReviewer?: boolean;
}

// ---- TestRail parity: plans, run edits, bulk changes, result statuses ----

export class CreatePlanDto {
  @IsString() @Length(1, 200) name!: string;
  @IsOptional() @IsString() @Length(0, 4000) description?: string;
  @IsOptional() @IsUUID() releaseId?: string;
  /** The runs to start in the plan, each with its own scope, as TestRail's plan entries. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => CreateRunDto) runs?: CreateRunDto[];
}

export class UpdatePlanDto {
  @IsOptional() @IsString() @Length(1, 200) name?: string;
  @IsOptional() @IsString() @Length(0, 4000) description?: string | null;
  @IsOptional() @IsUUID() releaseId?: string | null;
}

export class UpdateRunDto extends UpdatePlanDto {}

export class RerunDto {
  @IsOptional() @IsString() @Length(1, 200) name?: string;
  /** Only tests with one of these statuses, such as ["failed", "blocked", "retest", "untested"]; all tests when empty. */
  @IsOptional() @IsArray() @IsIn(RESULT_STATUSES, { each: true }) only?: string[];
}

export class CaseRefsDto {
  @IsArray() @ArrayMaxSize(2000) @IsString({ each: true }) caseRefs!: string[];
  @IsOptional() @IsUUID() assignTo?: string;
}

export class BulkResultDto {
  @IsArray() @ArrayMaxSize(2000) @IsString({ each: true }) caseRefs!: string[];
  @IsIn(RESULT_STATUSES) status!: (typeof RESULT_STATUSES)[number];
  @IsOptional() @IsUUID() customStatusId?: string;
  @IsOptional() @IsString() @Length(0, 4000) message?: string;
}

export class BulkCasesDto {
  @IsArray() @ArrayMaxSize(2000) @IsString({ each: true }) caseRefs!: string[];
  @IsIn(['move', 'copy', 'update', 'delete', 'undelete']) action!: 'move' | 'copy' | 'update' | 'delete' | 'undelete';
  /** The section to move or copy to, such as "Checkout > Payments"; empty for no section. */
  @IsOptional() @IsString() @Length(0, 300) feature?: string;
  @IsOptional() @IsIn(CASE_TYPES) type?: (typeof CASE_TYPES)[number];
  @IsOptional() @IsIn(CASE_PRIORITIES) priority?: (typeof CASE_PRIORITIES)[number];
}

const COUNTS_AS = ['passed', 'failed', 'blocked', 'retest', 'skipped'] as const;

export class ResultStatusDto {
  @IsString() @Length(1, 40) name!: string;
  @IsOptional() @IsString() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string;
  @IsIn(COUNTS_AS) countsAs!: (typeof COUNTS_AS)[number];
}

export class UpdateResultStatusDto {
  @IsOptional() @IsString() @Length(1, 40) name?: string;
  @IsOptional() @IsString() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string;
  @IsOptional() @IsIn(COUNTS_AS) countsAs?: (typeof COUNTS_AS)[number];
  @IsOptional() @IsBoolean() active?: boolean;
}

import { IsIn } from 'class-validator';
import { ASSIST_KINDS, type AssistKind } from './assist.js';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { REJECT_REASONS, type RejectReason } from './feedback.js';
import { TestStepDto } from '../testing/testing.dto.js';

export class UpdateAiSettingsDto {
  /** Claude model ID, such as `claude-opus-5-5`, or, with your own model server, the name it gives a model (`qwen3:8b`). */
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9][\w.:/-]{0,99}$/, { message: 'model must be a model ID, such as claude-sonnet-5-6' })
  model?: string;

  /** The team's own Anthropic API key. Leave out to keep the stored key. */
  @IsOptional() @IsString() @Length(20, 400)
  apiKey?: string;

  /** Tokens, sent and received, the workspace may use in a calendar month (UTC). Null takes the limit away. */
  @IsOptional() @IsInt() @Min(1000) @Max(1_000_000_000_000)
  monthlyTokenLimit?: number | null;

  /** Tokens one actor (a person or agent token) may use in a day (UTC). Null takes the limit away. */
  @IsOptional() @IsInt() @Min(1000) @Max(1_000_000_000_000)
  dailyTokenLimitPerActor?: number | null;
}

/** Why a draft was turned down; the next drafts in the project learn from it. */
export class RejectDraftDto {
  @IsOptional() @IsIn(REJECT_REASONS) reason?: RejectReason;
  @IsOptional() @IsString() @Length(0, 500) note?: string;
}

export class AiOutcomeDto {
  /** What became of the text: posted as written, changed first, or thrown away. */
  @IsIn(['used', 'edited', 'not_used']) outcome!: 'used' | 'edited' | 'not_used';
}

export class AiUsageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days?: number;
}

/** Edits a person makes to a draft before accepting it. */
export class AcceptDraftDto {
  @IsOptional() @IsString() @Length(1, 300) title?: string;
  @IsOptional() @IsString() preconditions?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => TestStepDto)
  steps?: TestStepDto[];
}

export class ListDraftsQuery {
  @IsOptional() @Matches(/^(pending|accepted|rejected|all)$/) status?: string;
}

/** What to read and where the tests run, when generating cases from a ticket's requirements. */
export class DesignRequestDto {
  /** Links to the requirement's wiki pages, beyond the ones the ticket already links to. */
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @Length(1, 2000, { each: true })
  pages?: string[];

  /** Requirement text pasted in: meeting decisions, a spec that lives elsewhere. */
  @IsOptional() @IsString() @Length(0, 50000) notes?: string;

  /** Where the tests run, such as Web, iOS or API; the first is the main one. */
  @IsOptional() @IsArray() @ArrayMaxSize(6) @IsString({ each: true }) @Length(1, 30, { each: true })
  surfaces?: string[];

  /** Other tickets of the same project chosen together with this one, read for what they share with it. */
  @IsOptional() @IsArray() @ArrayMaxSize(9) @Matches(/^[A-Za-z][A-Za-z0-9]{1,9}-\d+$/, { each: true })
  with?: string[];
}

export class DesignVersionQuery {
  /** Which version to read; the newest when left out. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) version?: number;
}

export class DesignLineDto {
  /** The line that is changed, such as BR-2. Left out for a new one. */
  @IsOptional() @Matches(/^(AC|BR|NV)-\d+$/) id?: string;
  @IsString() @Length(1, 1000) text!: string;
}

/** What a design says after a person changed it. A line that is left out is taken out. */
export class EditDesignDto {
  /** The newest version, which these changes were made to. */
  @IsInt() @Min(1) version!: number;
  /** Criteria that were worked out; the ticket's own are changed on the ticket. */
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => DesignLineDto) criteria!: DesignLineDto[];
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => DesignLineDto) rules!: DesignLineDto[];
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => DesignLineDto) never!: DesignLineDto[];
  @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @Length(1, 1000, { each: true }) questions!: string[];
}

export class AssistDto {
  /** What to write: a reply to the last comment, a status update, a summary of the comments, or a clearer description. */
  @IsIn(ASSIST_KINDS) kind!: AssistKind;
}

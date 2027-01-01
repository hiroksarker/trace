import { IsBoolean, IsIn, IsISO8601, IsOptional, IsString, IsUUID, Length, Matches, ValidateIf } from 'class-validator';
import { GOAL_OUTCOMES, type GoalOutcome } from './scrum.js';

export class CreateProjectDto {
  @Matches(/^[A-Z][A-Z0-9]{1,9}$/, { message: 'key must be 2-10 capitals or digits, starting with a letter' })
  key!: string;
  @IsString() @Length(1, 120) name!: string;
  /** Private, the default, lets in only the people added to it; open lets in the whole workspace. */
  @IsOptional() @IsIn(['open', 'private']) access?: 'open' | 'private';
}

export class DeleteProjectDto {
  /** The project's key, typed again, so nobody deletes one by mistake. */
  @IsString() @Length(1, 20) confirm!: string;
}

export class CreateReleaseDto {
  @IsString() @Length(1, 120) name!: string;
  /** The release date. */
  @IsOptional() @IsISO8601() targetDate?: string;
  @IsOptional() @IsISO8601() startDate?: string;
  @IsOptional() @IsString() @Length(0, 2000) description?: string;
  /** The person who sees the release out. */
  @IsOptional() @IsUUID() driverId?: string;
}

export class UpdateReleaseDto {
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsISO8601() targetDate?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsISO8601() startDate?: string | null;
  @IsOptional() @IsString() @Length(0, 2000) description?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() driverId?: string | null;
  /** True marks it released (today, unless it has a release date); false takes it back to unreleased. */
  @IsOptional() @IsBoolean() released?: boolean;
  @IsOptional() @IsBoolean() archived?: boolean;
  /** How far along an unreleased release is. */
  @IsOptional() @IsIn(['planned', 'in_progress', 'testing', 'ready']) stage?: string;
  /** The page's own section: a heading, and Markdown under it. */
  @IsOptional() @IsString() @Length(0, 120) sectionTitle?: string;
  @IsOptional() @IsString() @Length(0, 50_000) sectionBody?: string;
  /** With `released: true`: the release its unfinished work items move to. */
  @IsOptional() @IsUUID() moveUnfinishedTo?: string;
}

export class CreateSprintDto {
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsString() @Length(0, 500) goal?: string;
  /** True for a sprint planned from the backlog: it waits for "Start sprint" whatever its dates. */
  @IsOptional() @IsBoolean() future?: boolean;
  @IsOptional() @IsISO8601() startsOn?: string;
  @IsOptional() @IsISO8601() endsOn?: string;
}

export class UpdateSprintDto {
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  /** What the team commits to this sprint, in a sentence. */
  @IsOptional() @IsString() @Length(0, 500) goal?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsISO8601() startsOn?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsISO8601() endsOn?: string | null;
}

export class StartSprintDto {
  @IsOptional() @IsString() @Length(0, 500) goal?: string;
  /** Defaults to today. */
  @IsOptional() @IsISO8601() startsOn?: string;
  /** Defaults to two weeks after the start. */
  @IsOptional() @IsISO8601() endsOn?: string;
}

export class CompleteSprintDto {
  /** Where unfinished work goes: "backlog", "new" (a new sprint after this one) or a future sprint's id. */
  @IsString() @Length(1, 60) moveTo!: string;
  /** The Sprint Review's verdict: was the Sprint Goal met? */
  @IsOptional() @IsIn(GOAL_OUTCOMES) goalOutcome?: GoalOutcome;
  /** What was shown at the review and what stakeholders said, which may change the backlog. */
  @IsOptional() @IsString() @Length(0, 4000) reviewNotes?: string;
}

export class SprintRetroDto {
  @IsOptional() @IsString() @Length(0, 4000) wentWell?: string;
  @IsOptional() @IsString() @Length(0, 4000) improve?: string;
  /** Improvements the team commits to, one per line; each becomes a task. */
  @IsOptional() @IsString() @Length(0, 4000) actions?: string;
  /** Where the improvement tasks go: the next sprint (the default) or the backlog. */
  @IsOptional() @IsIn(['next', 'backlog']) actionsTo?: 'next' | 'backlog';
}

export class CreateProductGoalDto {
  /** The long-term objective the backlog works toward, in a sentence. */
  @IsString() @Length(1, 1000) statement!: string;
  /** How the team will know it is reached. */
  @IsOptional() @IsString() @Length(0, 1000) measure?: string;
}

export class UpdateProductGoalDto {
  @IsOptional() @IsString() @Length(1, 1000) statement?: string;
  @IsOptional() @IsString() @Length(0, 1000) measure?: string;
  /** Closes the goal. */
  @IsOptional() @IsIn(['achieved', 'abandoned']) state?: 'achieved' | 'abandoned';
  /** Why it closed, or what was learned. */
  @IsOptional() @IsString() @Length(0, 2000) note?: string;
}

export class RankItemDto {
  /** The item being moved, such as WEB-12. */
  @IsString() @Length(3, 30) ref!: string;
  /** The item it now sits under, if any. */
  @IsOptional() @IsString() @Length(3, 30) after?: string;
  /** The item it now sits over, if any. */
  @IsOptional() @IsString() @Length(3, 30) before?: string;
  /** Moves it into this sprint too; null sends it to the backlog. Leave out to keep its sprint. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() sprintId?: string | null;
}

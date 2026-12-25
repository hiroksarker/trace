import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf } from 'class-validator';
import { AREAS } from './draft.js';
import { DOC_KINDS, PROCESSES, type Area, type DocKind } from './pmbok.js';
import { RECORD_KINDS, type RecordKind } from './records.js';

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const IDS = PROCESSES.map((p) => p.id);

export class RecordsQuery {
  @IsOptional() @IsIn(RECORD_KINDS) kind?: RecordKind;
}

class RecordFieldsDto {
  @IsOptional() @IsString() @Length(0, 10_000) description?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() ownerId?: string | null;
  /** The day to look at it again. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, { message: 'reviewOn must be a day, such as 2027-03-31' }) reviewOn?: string | null;
  /** The kind's own fields, such as a risk's probability; null or '' clears one. */
  @IsOptional() @IsObject() details?: Record<string, unknown>;
  /** The work that answers it, such as `["WEB-3"]`; replaces the list. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @Length(3, 30, { each: true }) items?: string[];
}

export class CreateRecordDto extends RecordFieldsDto {
  @IsIn(RECORD_KINDS) kind!: RecordKind;
  @IsString() @Length(1, 300) title!: string;
}

export class UpdateRecordDto extends RecordFieldsDto {
  @IsOptional() @IsString() @Length(1, 300) title?: string;
  @IsOptional() @IsString() @Length(1, 30) status?: string;
}

export class DecideChangeDto {
  @IsBoolean() approve!: boolean;
  /** Why; kept with the change. */
  @IsString() @Length(1, 2000) note!: string;
}

export class RecordWorkDto {
  @IsString() @Length(1, 300) title!: string;
}

export class TailorDto {
  @IsIn(['not_needed', 'elsewhere', 'needed']) choice!: 'not_needed' | 'elsewhere' | 'needed';
  /** Why it isn't needed, or where it is done. */
  @ValidateIf((o) => o.choice !== 'needed') @IsString() @Length(1, 500) reason?: string;
}

export class PlanPageDto {
  @IsIn(DOC_KINDS) kind!: DocKind;
  /** Use this page of the project's Docs, by its number, instead of writing a new one. */
  @IsOptional() @IsInt() @Min(1) page?: number;
}

export class BudgetDto {
  @IsOptional() @Matches(/^[A-Z]{3}$/, { message: 'currency must be three capitals, such as USD or BDT' }) currency?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e7) hourlyRate?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e11) contingency?: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, { message: 'startsOn must be a day, such as 2027-03-31' }) startsOn?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, { message: 'endsOn must be a day, such as 2027-03-31' }) endsOn?: string | null;
}

export class CostDto {
  @IsIn(['planned', 'actual']) kind!: 'planned' | 'actual';
  @IsIn(['people', 'software', 'suppliers', 'equipment', 'other']) category!: string;
  @IsString() @Length(1, 200) title!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1e11) amount!: number;
  @IsOptional() @Matches(DAY, { message: 'spentOn must be a day, such as 2027-03-31' }) spentOn?: string;
}

export class BaselineDto {
  /** Why it was saved, such as "Agreed with the sponsor". */
  @IsOptional() @IsString() @Length(0, 500) note?: string;
}

export class PlanDraftDto {
  /** What to draft; all three when left out. */
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsIn(AREAS, { each: true }) areas?: Area[];
  /** Work on these processes only, such as `["identify_risks"]`. */
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsIn(IDS, { each: true }) processes?: string[];
  /** What the model should know that isn't in the project. */
  @IsOptional() @IsString() @Length(0, 4000) notes?: string;
}

export class AcceptPlanDraftDto {
  @IsOptional() @IsString() @Length(1, 300) title?: string;
}

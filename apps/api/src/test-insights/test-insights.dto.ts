import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min } from 'class-validator';

export class ZoneQuery {
  /** The reader's time zone, such as `Asia/Dhaka`, so days are theirs. UTC without it. */
  @IsOptional() @IsString() @MaxLength(64) tz?: string;
}

export class DaysQuery extends ZoneQuery {
  /** How many days to look back: 1 to 365, 30 without it. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days?: number;
}

export class ReleaseReportQuery extends ZoneQuery {
  /** A milestone's id. */
  @IsOptional() @IsUUID() milestone?: string;
  /** Runs instead of a milestone, such as `WEB-RUN-3,WEB-RUN-4`. */
  @IsOptional() @IsString() @MaxLength(2000) runs?: string;
}

export class SaveReportDto extends ZoneQuery {
  @IsString() @Length(1, 200) name!: string;
  @IsOptional() @IsString() @MaxLength(4000) note?: string;
  /** Whether everyone in the project sees it. */
  @IsOptional() @IsBoolean() shared?: boolean;
  /** A milestone's id, or `runs`. */
  @IsOptional() @IsUUID() milestone?: string;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsString({ each: true }) runs?: string[];
}

export class UpdateReportDto {
  @IsOptional() @IsString() @Length(1, 200) name?: string;
  @IsOptional() @IsString() @MaxLength(4000) note?: string;
  @IsOptional() @IsBoolean() shared?: boolean;
}

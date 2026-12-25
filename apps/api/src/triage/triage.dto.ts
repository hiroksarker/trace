import { IsBoolean, IsIn, IsOptional, IsString, Length } from 'class-validator';

export class TriageDto {
  /** Ask the workspace's model to review the rule-based groups. */
  @IsOptional() @IsBoolean() useAi?: boolean;
}

export class FileGroupDto {
  @IsOptional() @IsString() @Length(1, 300) title?: string;
  /** Only used when the group is filed as a bug. */
  @IsOptional() @IsIn(['minor', 'major', 'critical']) severity?: 'minor' | 'major' | 'critical';
}

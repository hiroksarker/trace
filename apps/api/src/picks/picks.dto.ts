import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

export class PickTestsDto {
  /** Paths the change touches, as `git diff --name-only` prints them. */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(2000) @IsString({ each: true }) @Length(1, 500, { each: true })
  files!: string[];

  /** The commit being tested. Its files are kept so later picks can learn from this run's results. */
  @IsOptional() @IsString() @Matches(/^[0-9a-fA-F]{6,64}$/, { message: 'commit must be a hex SHA' }) commit?: string;

  @IsOptional() @IsInt() @Min(1) @Max(500) limit?: number;
}

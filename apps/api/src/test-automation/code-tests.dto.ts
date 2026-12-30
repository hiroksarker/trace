import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';

const TOOLS = ['playwright', 'jest', 'vitest', 'cypress'] as const;

export class ToolDto {
  @IsIn(TOOLS) tool!: (typeof TOOLS)[number];
  /** Its folder inside the project; empty for the project itself. */
  @IsString() @Length(0, 500) dir!: string;
}

export class FoundProjectDto {
  @IsString() @Length(1, 1000) path!: string;
  @IsString() @Length(1, 200) name!: string;
  @IsString() @Length(0, 300) branch!: string;
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => ToolDto) tools!: ToolDto[];
}

export class RunnerProjectsDto {
  @IsString() @Length(1, 60) runner!: string;
  /** Made anew each time the runner starts. */
  @IsString() @Length(8, 60) session!: string;
  /** The first time after a start. It takes over from an older runner with the same name. */
  @IsOptional() @IsBoolean() first?: boolean;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => FoundProjectDto) projects!: FoundProjectDto[];
}

export class ClaimCodeDto {
  @IsString() @Length(1, 60) runner!: string;
  @IsString() @Length(8, 60) session!: string;
  /** It can also read pages out of code, for a test plan. */
  @IsOptional() @IsBoolean() plans?: boolean;
}

export class CodeTestDto {
  @IsString() @Length(1, 1000) key!: string;
  @IsOptional() @IsString() @Length(1, 2000) ciKey?: string;
  @IsIn(['playwright', 'jest', 'vitest']) tool!: 'playwright' | 'jest' | 'vitest';
  @IsString() @Length(0, 500) dir!: string;
  @IsString() @Length(1, 1000) file!: string;
  @IsOptional() @IsInt() @Min(0) line?: number | null;
  /** The groups it is in, and its own name last. */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsString({ each: true }) @Length(0, 1000, { each: true }) titles!: string[];
  @IsString() @Length(0, 200) variant!: string;
}

export class CodeListingDto {
  @IsArray() @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => CodeTestDto) tests!: CodeTestDto[];
  /** What couldn't be read. */
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @Length(1, 500, { each: true }) problems!: string[];
  /** Nothing could be read, and why. */
  @IsOptional() @IsString() @Length(1, 500) error?: string;
  @IsOptional() @IsString() @Length(0, 300) branch?: string;
  @IsOptional() @IsString() @Length(0, 64) commit?: string;
  /** Where its app most likely answers while someone works on it. */
  @IsOptional() @IsString() @Length(1, 200) @Matches(/^https?:\/\//) site?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => ToolDto) tools?: ToolDto[];
}

export class CodeStepDto {
  @IsInt() @Min(1) @Max(1000) index!: number;
  @IsString() @Length(0, 500) action!: string;
}

export class CodeStepsDto {
  @IsArray() @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => CodeStepDto) steps!: CodeStepDto[];
}

export class PickProjectDto {
  @IsString() @Length(1, 60) runner!: string;
  @IsString() @Length(1, 1000) path!: string;
}

export class AddCodeProjectsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => PickProjectDto) projects!: PickProjectDto[];
}

export class RunCodeTestsDto {
  /** Tests of one or more projects, by their ids in `code-tests`. */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID(undefined, { each: true }) ids!: string[];
  @IsOptional() @IsString() @Length(1, 200) name?: string;
}

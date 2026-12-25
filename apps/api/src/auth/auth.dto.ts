import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import { ROLES } from './auth.guard.js';

export class SignupDto {
  @IsEmail() email!: string;
  @IsString() @Length(1, 120) name!: string;
  @IsString() @Length(10, 200, { message: 'password must be at least 10 characters' }) password!: string;
  @IsString() @Length(1, 120) workspaceName!: string;
}

export class LoginDto {
  @IsEmail() email!: string;
  @IsString() password!: string;
  /** The code from their app or a recovery code, when they have two-step sign-in. */
  @IsOptional() @IsString() @Length(0, 40) code?: string;
}

export class AcceptInviteDto {
  @IsString() token!: string;
  @IsString() @Length(10, 200, { message: 'password must be at least 10 characters' }) password!: string;
  @IsOptional() @IsString() @Length(0, 40) code?: string;
}

export class MfaStartDto {
  @IsString() @Length(1, 200) password!: string;
}

export class MfaCodeDto {
  @IsString() @Length(1, 40) code!: string;
}

export class MfaOffDto {
  @IsString() @Length(1, 200) password!: string;
  @IsString() @Length(1, 40) code!: string;
}

export class MfaRequiredDto {
  @IsBoolean() required!: boolean;
}

export class LinkDto {
  @IsString() @Length(10, 200) token!: string;
}

export class ForgotDto {
  @IsEmail() email!: string;
}

export class ChangePasswordDto {
  @IsString() @Length(1, 200) current!: string;
  @IsString() @Length(10, 200, { message: 'password must be at least 10 characters' }) password!: string;
  /** Also end the tokens made for scripts and CI. Yes unless it says false. */
  @IsOptional() @IsBoolean() endTokens?: boolean;
}

export class CreateWorkspaceDto {
  @IsString() @Length(1, 120) name!: string;
}

export class CreateTokenDto {
  @IsString() @Length(1, 60) name!: string;
  @IsIn(['personal', 'agent']) kind!: 'personal' | 'agent';
  /** Required for agent tokens: the one workspace the agent may act in. */
  @IsOptional() @IsUUID() workspaceId?: string;
  /** A year when left out; null never ends. */
  @IsOptional() @IsInt() @Min(1) @Max(3650) expiresInDays?: number | null;
}

export class AddMemberDto {
  @IsEmail() email!: string;
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsIn(ROLES) role?: (typeof ROLES)[number];
  /** Add them even if their account's email was never shown to be theirs. */
  @IsOptional() @IsBoolean() unproved?: boolean;
}

export class UpdateMemberDto {
  @IsIn(ROLES) role!: (typeof ROLES)[number];
}

import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { Public, type Principal } from '../auth/auth.guard.js';
import { Me } from '../common/context.js';
import { SignupService } from './signup.service.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class RegisterDto {
  @IsEmail() @MaxLength(254) email!: string;
}

export class RegisterLinkDto {
  @IsString() @Length(10, 200) token!: string;
}

export class AskAccessDto {
  @Transform(trim) @IsString() @Length(1, 120) workspaceName!: string;
  /** What they want Trace for, for whoever decides. */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}

export class FinishDto extends AskAccessDto {
  @IsString() @Length(10, 200) token!: string;
  @Transform(trim) @IsString() @Length(1, 120) name!: string;
  @IsString() @Length(10, 200, { message: 'password must be at least 10 characters' }) password!: string;
}

/** Making an account on a server where the owner approves each one (ALLOW_SIGNUP=approval). */
@Controller()
export class SignupController {
  constructor(private readonly signup: SignupService) {}

  /** Emails a link to go on with. Answers the same whether or not the email has an account. */
  @Public() @Post('auth/register') @HttpCode(200)
  register(@Body() dto: RegisterDto) {
    return this.signup.register(dto.email);
  }

  /** Whose sign-up link this is, for the page that asks for the rest. */
  @Public() @Post('auth/register/link') @HttpCode(200)
  link(@Body() dto: RegisterLinkDto) {
    return this.signup.link(dto.token);
  }

  /** Makes the account, asks for access, and signs in. Until someone approves, the account opens nothing. */
  @Public() @Post('auth/register/finish') @HttpCode(200)
  finish(@Body() dto: FinishDto) {
    return this.signup.finish(dto);
  }

  /** Your own request, and whether you decide on other people's and how many wait. */
  @Get('access-request')
  mine(@Me() me: Principal) {
    return this.signup.mine(me);
  }

  /** Asks for a workspace, for an account that is in none. */
  @Post('access-request')
  ask(@Me() me: Principal, @Body() dto: AskAccessDto) {
    return this.signup.ask(me, dto);
  }

  /** Everyone who asked. Only for the server's owner, its first account. */
  @Get('access-requests')
  list(@Me() me: Principal) {
    return this.signup.list(me);
  }

  /** Makes their workspace, which starts the free month, and emails them. */
  @Post('access-requests/:accountId/approve') @HttpCode(200)
  approve(@Me() me: Principal, @Param('accountId', new ParseUUIDPipe()) accountId: string) {
    return this.signup.decide(me, accountId, true);
  }

  @Post('access-requests/:accountId/refuse') @HttpCode(200)
  refuse(@Me() me: Principal, @Param('accountId', new ParseUUIDPipe()) accountId: string) {
    return this.signup.decide(me, accountId, false);
  }
}

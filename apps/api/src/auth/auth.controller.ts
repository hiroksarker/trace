import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Ctx, Me, type RequestContext } from '../common/context.js';
import {
  AcceptInviteDto,
  AddMemberDto,
  ChangePasswordDto,
  CreateTokenDto,
  CreateWorkspaceDto,
  ForgotDto,
  LinkDto,
  LoginDto,
  MfaCodeDto,
  MfaOffDto,
  MfaRequiredDto,
  MfaStartDto,
  SignupDto,
  UpdateMemberDto,
} from './auth.dto.js';
import { MinRole, PeopleOnly, Public, type Principal } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { MfaService } from './mfa.service.js';

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly mfa: MfaService) {}

  @Public() @Post('auth/signup')
  signup(@Body() dto: SignupDto) {
    return this.auth.signup(dto);
  }

  @Public() @Post('auth/login') @HttpCode(200)
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto.email, dto.password, dto.code);
  }

  @Public() @Post('auth/accept-invite') @HttpCode(200)
  acceptInvite(@Body() dto: AcceptInviteDto) {
    return this.auth.acceptInvite(dto.token, dto.password, dto.code);
  }

  /** Whose invite or password link this is, for the page that asks for the new password. */
  @Public() @Post('auth/link') @HttpCode(200)
  link(@Body() dto: LinkDto) {
    return this.auth.link(dto.token);
  }

  /** Emails a link to set a new password. Answers the same whether or not the account exists. */
  @Public() @Post('auth/forgot') @HttpCode(200)
  forgot(@Body() dto: ForgotDto) {
    return this.auth.forgot(dto.email);
  }

  @Post('auth/password') @HttpCode(200)
  changePassword(@Me() me: Principal, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(me, dto.current, dto.password, dto.endTokens);
  }

  @Get('auth/mfa')
  mfaStatus(@Me() me: Principal) {
    return this.mfa.status(me);
  }

  /** The secret for an authenticator app. Two-step sign-in starts once `confirm` gets a right code. */
  @Post('auth/mfa/start') @HttpCode(200)
  mfaStart(@Me() me: Principal, @Body() dto: MfaStartDto) {
    return this.mfa.start(me, dto.password);
  }

  @Post('auth/mfa/confirm') @HttpCode(200)
  mfaConfirm(@Me() me: Principal, @Body() dto: MfaCodeDto) {
    return this.mfa.confirm(me, dto.code);
  }

  /** New recovery codes; the old ones stop working. */
  @Post('auth/mfa/recovery-codes') @HttpCode(200)
  mfaRenew(@Me() me: Principal, @Body() dto: MfaCodeDto) {
    return this.mfa.renew(me, dto.code);
  }

  @Post('auth/mfa/off') @HttpCode(200)
  mfaOff(@Me() me: Principal, @Body() dto: MfaOffDto) {
    return this.mfa.off(me, dto.password, dto.code);
  }

  /** Requires two-step sign-in of everyone who signs in to this workspace with a password. */
  @PeopleOnly() @MinRole('owner') @Put('workspace/mfa')
  mfaRequired(@Ctx() ctx: RequestContext, @Me() me: Principal, @Body() dto: MfaRequiredDto) {
    return this.mfa.setRequired(ctx, me, dto.required);
  }

  @Post('auth/logout') @HttpCode(200)
  logout(@Me() me: Principal) {
    return this.auth.logout(me);
  }

  @Get('me')
  me(@Me() me: Principal) {
    return this.auth.me(me);
  }

  @Post('workspaces')
  createWorkspace(@Me() me: Principal, @Body() dto: CreateWorkspaceDto) {
    return this.auth.createWorkspace(me, dto.name);
  }

  @Post('tokens')
  createToken(@Me() me: Principal, @Body() dto: CreateTokenDto) {
    return this.auth.createToken(me, dto);
  }

  @Get('tokens')
  listTokens(@Me() me: Principal) {
    return this.auth.listTokens(me);
  }

  @Delete('tokens/:id')
  revokeToken(@Me() me: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.auth.revokeToken(me, id);
  }

  @Get('members')
  listMembers(@Ctx() ctx: RequestContext, @Query('all') all?: string) {
    return this.auth.listMembers(ctx, all === 'true');
  }

  @PeopleOnly() @MinRole('admin') @Post('members')
  addMember(@Ctx() ctx: RequestContext, @Me() me: Principal, @Body() dto: AddMemberDto) {
    return this.auth.addMember(ctx, me, dto);
  }

  @PeopleOnly() @MinRole('admin') @Patch('members/:id')
  updateMember(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateMemberDto) {
    return this.auth.updateMember(ctx, id, dto.role);
  }

  /** A new invite link, or for someone who already has a password, a link to set a new one. */
  @PeopleOnly() @MinRole('admin') @Post('members/:id/link')
  memberLink(@Ctx() ctx: RequestContext, @Me() me: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.auth.memberLink(ctx, me, id);
  }

  /** Turns off two-step sign-in for someone who lost their phone and their recovery codes. */
  @PeopleOnly() @MinRole('admin') @Delete('members/:id/mfa')
  resetMfa(@Ctx() ctx: RequestContext, @Me() me: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.auth.resetMfa(ctx, me, id);
  }

  @PeopleOnly() @MinRole('admin') @Delete('members/:id')
  removeMember(@Ctx() ctx: RequestContext, @Me() me: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.auth.removeMember(ctx, me, id);
  }
}

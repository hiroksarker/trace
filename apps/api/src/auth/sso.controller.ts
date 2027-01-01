import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query, Redirect, Req, Res } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, Length } from 'class-validator';
import type { Request, Response } from 'express';
import { Ctx, Me, type RequestContext } from '../common/context.js';
import { MinRole, PeopleOnly, Public, type Principal } from './auth.guard.js';
import { mailOn } from './emails.js';
import { signupMode } from './signup-mode.js';
import { publicUrl, SsoService } from './sso.service.js';
import { randomSecret } from './sso.js';

/** Marks the browser that starts a sign-in. Kept for as long as someone may take at the provider. */
const COOKIE = 'trace_sso';
const COOKIE_MS = 15 * 60_000;

const browserOf = (req: Request): string | null =>
  /(?:^|;\s*)trace_sso=([\w-]{20,200})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1] ?? null;

/** The browser's mark, made if it has none. Two tabs that sign in at once share it. */
function markBrowser(req: Request, res: Response): string {
  const mark = browserOf(req) ?? randomSecret();
  res.cookie(COOKIE, mark, {
    httpOnly: true, sameSite: 'lax', secure: publicUrl().startsWith('https:'), path: '/v1/auth/sso', maxAge: COOKIE_MS,
  });
  return mark;
}

class StartQuery {
  /** Pre-fills the account picker with this email. */
  @IsOptional() @IsString() @Length(3, 254) hint?: string;
  /** Set when Trace sent the browser on to its own address, so that it does so once. */
  @IsOptional() @IsString() @Length(1, 1) moved?: string;
}

class CallbackQuery {
  @IsOptional() @IsString() @Length(1, 4096) code?: string;
  @IsOptional() @IsString() @Length(1, 512) state?: string;
  @IsOptional() @IsString() @Length(1, 200) error?: string;
  @IsOptional() @IsString() @Length(1, 2000) error_description?: string;
  // Providers add these; they are not used.
  @IsOptional() @IsString() scope?: string;
  @IsOptional() @IsString() authuser?: string;
  @IsOptional() @IsString() hd?: string;
  @IsOptional() @IsString() prompt?: string;
  @IsOptional() @IsString() session_state?: string;
  @IsOptional() @IsString() iss?: string;
}

class SamlResponseDto {
  @IsString() @Length(1, 1_000_000) SAMLResponse!: string;
  @IsOptional() @IsString() @Length(0, 2000) RelayState?: string;
}

class ExchangeDto {
  @IsString() @Length(10, 200) code!: string;
}

class SsoPolicyDto {
  @IsBoolean() required!: boolean;
}

/** Google, Microsoft and SAML sign-in, and the workspace policy that requires it. */
@Controller()
export class SsoController {
  constructor(private readonly sso: SsoService) {}

  /** Which sign-in buttons to show, whether a forgotten password can be fixed by email, and whether people may ask for an account. */
  @Public() @Get('auth/sso')
  providers() {
    return { providers: this.sso.providers(), passwordEmail: mailOn(), register: mailOn() && signupMode() === 'approval' };
  }

  @Public() @Get('auth/sso/:provider/start') @Redirect()
  async start(@Param('provider') provider: string, @Query() q: StartQuery, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // The provider sends people back to PUBLIC_URL, and a cookie set at another address, such as 127.0.0.1, is not seen there.
    if (!q.moved && req.hostname !== new URL(publicUrl()).hostname) {
      const query = new URLSearchParams({ ...(q.hint ? { hint: q.hint } : {}), moved: '1' });
      return { url: `${publicUrl()}/v1/auth/sso/${encodeURIComponent(provider)}/start?${query}`, statusCode: 302 };
    }
    return { url: await this.sso.start(provider, markBrowser(req, res), q.hint), statusCode: 302 };
  }

  @Public() @Get('auth/sso/:provider/callback') @Redirect()
  async callback(@Param('provider') provider: string, @Query() q: CallbackQuery) {
    return { url: await this.sso.callback(provider, q), statusCode: 302 };
  }

  /** Where a SAML provider posts its answer. 303 makes the browser follow with a GET. */
  @Public() @Post('auth/sso/saml/callback') @Redirect()
  async samlCallback(@Body() dto: SamlResponseDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return { url: await this.sso.samlCallback(dto.SAMLResponse, () => markBrowser(req, res), dto.RelayState), statusCode: 303 };
  }

  /** This server's SAML metadata, to load into the provider. */
  @Public() @Get('auth/sso/saml/metadata') @Header('content-type', 'application/samlmetadata+xml; charset=utf-8')
  samlMetadata() {
    return this.sso.samlMetadata();
  }

  @Public() @Post('auth/sso/exchange') @HttpCode(200)
  exchange(@Body() dto: ExchangeDto, @Req() req: Request) {
    return this.sso.redeem(dto.code, browserOf(req));
  }

  @PeopleOnly() @MinRole('owner') @Put('workspace/sso')
  policy(@Ctx() ctx: RequestContext, @Me() me: Principal, @Body() dto: SsoPolicyDto) {
    return this.sso.setRequired({ workspaceId: ctx.workspaceId, authMethod: me.authMethod }, dto.required);
  }
}

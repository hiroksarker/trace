import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { IsEmail, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
import { Perm } from '../access/permissions.js';
import { MinRole } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { SendService } from './send.service.js';

export class ConnectTraceDto {
  @IsString() @Length(4, 300) url!: string;
  /** How they sign in there. The password is used once, to make a token, and not kept. */
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @Length(1, 500) password?: string;
  @IsOptional() @IsString() @Length(0, 40) code?: string;
  /** What the first answer gave, when it asked which workspace. */
  @IsOptional() @IsString() @Length(1, 2000) session?: string;
  /** Or a token they made there, for someone who signs in with Google, Microsoft or SAML. */
  @IsOptional() @IsString() @Length(8, 500) token?: string;
  /** Which workspace there, when the token opens several. */
  @IsOptional() @IsUUID() workspace?: string;
  /** The project's key there; the same as here when left out. */
  @IsOptional() @Matches(/^[A-Za-z][A-Za-z0-9]{1,9}$/, { message: 'key is 2 to 10 letters and digits, starting with a letter' }) key?: string;
}

/** Copies this project to another Trace, and again to bring the copy up to date. */
@Controller('projects/:key/copy-to')
export class SendController {
  constructor(private readonly send: SendService) {}

  @MinRole('admin') @Perm('administer') @Get()
  state(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.send.state(ctx, key);
  }

  @MinRole('admin') @Perm('administer') @Put()
  connect(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: ConnectTraceDto) {
    return this.send.connect(ctx, key, dto);
  }

  @MinRole('admin') @Perm('administer') @Delete()
  disconnect(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.send.disconnect(ctx, key);
  }

  @MinRole('admin') @Perm('administer') @Post('start') @HttpCode(200)
  start(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.send.start(ctx, key);
  }

  @MinRole('admin') @Perm('administer') @Post('stop') @HttpCode(200)
  stop(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.send.stop(ctx, key);
  }
}

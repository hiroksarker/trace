import { BadRequestException, Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Min } from 'class-validator';
import { Perm } from '../access/permissions.js';
import { MinRole } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { ReceiveService } from './receive.service.js';

export class StartCopyDto {
  @IsUUID() sourceId!: string;
  @Matches(/^[A-Z][A-Z0-9]{1,9}$/, { message: 'key is 2 to 10 capital letters and digits, starting with a letter' }) key!: string;
  @IsString() @Length(1, 120) name!: string;
  /** People there, by id, and the member each one is here. */
  @IsObject() people!: Record<string, string>;
}

export class CopyRowsDto {
  @IsInt() @Min(1) run!: number;
  @IsString() @Length(1, 60) table!: string;
  @IsArray() @ArrayMaxSize(1000) @IsObject({ each: true }) rows!: Record<string, unknown>[];
  /** The second pass, which only fills in what points at rows sent later. */
  @IsOptional() @IsBoolean() later?: boolean;
}

export class FinishCopyDto {
  @IsInt() @Min(1) run!: number;
}

/** Takes a project that another Trace sends. */
@Controller()
export class ReceiveController {
  constructor(private readonly copies: ReceiveService) {}

  @MinRole('admin') @Post('project-copies') @HttpCode(200)
  start(@Ctx() ctx: RequestContext, @Body() dto: StartCopyDto) {
    return this.copies.start(ctx, dto);
  }

  @MinRole('admin') @Perm('administer') @Post('projects/:key/copy/rows') @HttpCode(200)
  rows(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CopyRowsDto) {
    return this.copies.rows(ctx, key, dto);
  }

  /** A file's bytes, sent as application/octet-stream after its row. */
  @MinRole('admin') @Perm('administer') @Put('projects/:key/copy/files/:table/:id')
  file(
    @Ctx() ctx: RequestContext, @Param('key') key: string, @Param('table') table: string,
    @Param('id', new ParseUUIDPipe()) id: string, @Query('run') run: string, @Body() data: unknown,
  ) {
    if (!Buffer.isBuffer(data) || !data.length) throw new BadRequestException('send the file as the body, with content-type application/octet-stream');
    return this.copies.file(ctx, key, Number(run), table, id, data);
  }

  @MinRole('admin') @Perm('administer') @Post('projects/:key/copy/finish') @HttpCode(200)
  finish(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: FinishCopyDto) {
    return this.copies.finish(ctx, key, dto.run);
  }
}

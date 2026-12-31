import { Body, Controller, Get, Put } from '@nestjs/common';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { MinRole } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { LicenceService } from './licence.service.js';

export class LicenceDto {
  @IsString() @IsNotEmpty() @MaxLength(4000) key!: string;
}

/** The workspace's free month and licence. */
@Controller('licence')
export class LicenceController {
  constructor(private readonly licence: LicenceService) {}

  /** Which features are paid, and until when they work here. */
  @Get()
  get(@Ctx() ctx: RequestContext) {
    return this.licence.get(ctx);
  }

  /** Adds a licence key, which opens the paid features until its end date. */
  @MinRole('admin') @Put()
  set(@Ctx() ctx: RequestContext, @Body() dto: LicenceDto) {
    return this.licence.set(ctx, dto.key);
  }
}

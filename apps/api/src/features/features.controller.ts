import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { IsBoolean } from 'class-validator';
import { MinRole } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { FeaturesService } from './features.service.js';

class SwitchDto {
  @IsBoolean() on!: boolean;
}

/** The parts of Trace a workspace can turn on and off. */
@Controller('features')
export class FeaturesController {
  constructor(private readonly features: FeaturesService) {}

  /** The features that can be switched, and whether each is on. */
  @Get()
  list(@Ctx() ctx: RequestContext) {
    return this.features.list(ctx);
  }

  /** Turns a feature on or off for the whole workspace. Nothing it holds is deleted. */
  @MinRole('admin') @Put(':id')
  set(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() dto: SwitchDto) {
    return this.features.set(ctx, id, dto.on);
  }
}

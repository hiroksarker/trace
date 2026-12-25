import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { PickTestsDto } from './picks.dto.js';
import { PicksService } from './picks.service.js';

@Controller()
export class PicksController {
  constructor(private readonly picks: PicksService) {}

  /** Which tests to run for a change. A POST because the file list can be long. */
  @Perm('browse')
  @Post('projects/:key/test-picks')
  @HttpCode(200)
  pick(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: PickTestsDto) {
    return this.picks.pick(ctx, key, dto);
  }
}

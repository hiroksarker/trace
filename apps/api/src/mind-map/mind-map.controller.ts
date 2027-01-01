import { Controller, Get, Param } from '@nestjs/common';
import { Ctx, type RequestContext } from '../common/context.js';
import { MindMapService } from './mind-map.service.js';

@Controller()
export class MindMapController {
  constructor(private readonly maps: MindMapService) {}

  /** The latest result of every test case that has one, for the mind map of a feature. */
  @Get('projects/:key/latest-results')
  latest(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.maps.latest(ctx, key);
  }
}

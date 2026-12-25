import { Controller, Get, Param, Query } from '@nestjs/common';
import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { Ctx, type RequestContext } from '../common/context.js';
import { RoadmapService } from './roadmap.service.js';
import { COMPLETED, type Completed } from './roadmap.js';

export class RoadmapQuery {
  /** Project keys, comma separated, such as "WEB,APP"; leave out for every project. */
  @IsOptional() @IsString() @Length(0, 400) projects?: string;
  /** Done epics: hide (the default), those finished in the last 1m, 3m or 6m, or all. */
  @IsOptional() @IsIn(COMPLETED) completed?: Completed;
}

@Controller()
export class RoadmapController {
  constructor(private readonly roadmap: RoadmapService) {}

  @Get('roadmap')
  get(@Ctx() ctx: RequestContext, @Query() q: RoadmapQuery) {
    const keys = (q.projects ?? '').split(',').map((k) => k.trim()).filter(Boolean);
    return this.roadmap.roadmap(ctx, keys, q.completed ?? 'hide');
  }

  @Get('roadmap/epics/:ref/children')
  children(@Ctx() ctx: RequestContext, @Param('ref') ref: string) {
    return this.roadmap.children(ctx, ref);
  }
}

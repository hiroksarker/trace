import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { IsIn, IsOptional, IsUUID, Matches, ValidateIf } from 'class-validator';
import { Ctx, type RequestContext } from '../common/context.js';
import { HOME_TABS, HomeService, type HomeTab } from './home.service.js';

class TabQuery {
  @IsOptional() @IsIn(HOME_TABS) tab?: HomeTab;
}

class MineQuery {
  /** "true" adds items done in the last 30 days. */
  @IsOptional() @IsIn(['true', 'false']) done?: string;
}

class DueQuery {
  /** The caller's own date, such as 2027-01-31; the server's when not given. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) today?: string;
}

class LandingDto {
  /** A dashboard to land on after signing in, or null for For you. */
  @ValidateIf((_, v) => v !== null) @IsUUID() dashboardId!: string | null;
}

/** The For you page: each person's own way back into their work, across projects. */
@Controller('home')
export class HomeController {
  constructor(private readonly home: HomeService) {}

  @Get()
  summary(@Ctx() ctx: RequestContext) {
    return this.home.summary(ctx);
  }

  @Get('items')
  items(@Ctx() ctx: RequestContext, @Query() q: TabQuery) {
    return this.home.items(ctx, q.tab ?? 'worked');
  }

  /** My work: the caller's items as assignee, QA assignee or reporter, soonest due first. */
  @Get('mine')
  mine(@Ctx() ctx: RequestContext, @Query() q: MineQuery) {
    return this.home.mine(ctx, q.done === 'true');
  }

  @Get('mine/due')
  mineDue(@Ctx() ctx: RequestContext, @Query() q: DueQuery) {
    return this.home.mineDue(ctx, q.today ?? new Date().toISOString().slice(0, 10));
  }

  @Put('landing')
  setLanding(@Ctx() ctx: RequestContext, @Body() dto: LandingDto) {
    return this.home.setLanding(ctx, dto.dashboardId ?? null);
  }
}

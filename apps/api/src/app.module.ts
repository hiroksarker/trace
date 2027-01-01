import { Controller, Get, Global, Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ProjectAccessGuard } from './access/access.guard.js';
import { AuditService } from './audit/audit.service.js';
import { AuthGuard, Public } from './auth/auth.guard.js';
import { PeopleOnlyGuard } from './auth/people-only.guard.js';
import { OnceInterceptor } from './common/once.js';
import { loadFeatures } from './core/engine.js';
import { FeatureGuard } from './core/feature.guard.js';
import { DbService } from './db/db.service.js';
import { EventsService } from './events/events.service.js';

const features = await loadFeatures();

@Controller('health')
class HealthController {
  constructor(private readonly db: DbService) {}

  @Public()
  @Get()
  async check() {
    await this.db.query('SELECT 1');
    return { status: 'ok' };
  }
}

@Global()
@Module({
  providers: [DbService, EventsService, AuditService],
  exports: [DbService, EventsService, AuditService],
})
class CoreModule {}

/** The core and every feature. A feature adds itself with a `feature.ts` in its own folder; nothing here changes. */
@Module({
  imports: [CoreModule],
  controllers: [HealthController, ...features.flatMap((f) => f.controllers ?? [])],
  providers: [
    // In this order: who is calling, is the feature on, may they do this in the project.
    { provide: APP_GUARD, useClass: AuthGuard },
    // Right after AuthGuard: an agent token never reaches a @PeopleOnly() route, whatever role it carries.
    { provide: APP_GUARD, useClass: PeopleOnlyGuard },
    { provide: APP_GUARD, useClass: FeatureGuard },
    { provide: APP_GUARD, useClass: ProjectAccessGuard },
    { provide: APP_INTERCEPTOR, useClass: OnceInterceptor },
    ...features.flatMap((f) => f.providers ?? []),
  ],
})
export class AppModule {}

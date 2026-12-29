import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import * as classTransformer from 'class-transformer';
import * as classValidator from 'class-validator';
import { AppModule } from './app.module.js';
import { requestInfo } from './audit/audit.service.js';
import { DbService } from './db/db.service.js';
import { CollabService } from './docs/collab.js';
import { migrate, migrationsDir } from './db/migrate.js';

// rawBody keeps the exact bytes GitHub signed, for webhook signature checks.
const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
// AI evaluations can carry thousands of tries.
app.useBodyParser('json', { limit: '10mb' });
// A SAML sign-in answer lists every group the person is in.
app.useBodyParser('urlencoded', { limit: '1mb', extended: true });
// Jira and TestRail imports send their CSV export as the body.
app.useBodyParser('text', { type: ['text/csv', 'text/plain'], limit: '25mb' });
// Browser runners send each step's screenshot as the body.
app.useBodyParser('raw', { type: ['image/jpeg', 'image/png'], limit: '5mb' });
// And a video of the whole test.
app.useBodyParser('raw', { type: 'video/webm', limit: '25mb' });
// Files attached to a ticket, up to 25 MB.
app.useBodyParser('raw', { type: 'application/octet-stream', limit: '25mb' });
// Behind a proxy, set TRUST_PROXY (for example 1, or loopback) so the audit log records the client's address.
if (process.env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);
// Request details for the audit log, available to any code this request runs.
app.use((req: { ip?: string; get(h: string): string | undefined }, _res: unknown, next: () => void) =>
  requestInfo.run({ ip: req.ip, userAgent: req.get('user-agent'), quiet: !!req.get('x-trace-quiet') }, next),
);
app.setGlobalPrefix('v1', { exclude: ['health'] });
app.useGlobalPipes(new ValidationPipe({
  whitelist: true, forbidNonWhitelisted: true, transform: true,
  // Named here because Nest's own lookup finds nothing once the API is packed into one folder (bundle.mjs).
  validatorPackage: classValidator, transformerPackage: classTransformer,
}));
app.enableShutdownHooks();

if (process.env.MIGRATE_ON_START !== 'false') {
  const applied = await migrate(app.get(DbService).pool, migrationsDir());
  if (applied.length) Logger.log(`applied migrations: ${applied.join(', ')}`, 'Migrate');
}

// Live co-editing of Docs pages shares the API's port: browsers open a socket on /v1/collab.
app.get(CollabService).attach(app.getHttpServer());

const port = Number(process.env.PORT ?? 3000);
// TRACE_BIND keeps it to one address of this computer, such as 127.0.0.1; without it, it listens on all.
if (process.env.TRACE_BIND) await app.listen(port, process.env.TRACE_BIND);
else await app.listen(port);
Logger.log(`Trace API on :${port}`, 'Bootstrap');

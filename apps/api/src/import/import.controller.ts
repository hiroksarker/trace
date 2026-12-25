import { BadRequestException, Body, Controller, Param, Post, Query } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { ImportService } from './import.service.js';

const csvBody = (body: unknown): string => {
  if (typeof body !== 'string' || !body.trim()) {
    throw new BadRequestException('send the CSV file as the request body with content-type text/csv');
  }
  return body;
};
const isDry = (v?: string) => v === 'true' || v === '1';

/** Imports from Jira and TestRail CSV exports. Re-running an import skips rows already imported. */
@Controller('projects/:key/import')
export class ImportController {
  constructor(private readonly imports: ImportService) {}

  @Perm('administer')
  @Post('jira')
  jira(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() body: unknown, @Query('dryRun') dryRun?: string) {
    return this.imports.jira(ctx, key, csvBody(body), isDry(dryRun));
  }

  @Perm('administer')
  @Post('testrail')
  testrail(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() body: unknown, @Query('dryRun') dryRun?: string) {
    return this.imports.testrail(ctx, key, csvBody(body), isDry(dryRun));
  }
}

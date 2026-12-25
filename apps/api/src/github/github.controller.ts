import { AuditService } from '../audit/audit.service.js';
import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { SecretBox } from '../common/secret-box.js';
import { MinRole, Public } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { recordHistory } from '../common/history.js';
import { DbService } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import { PicksService } from '../picks/picks.service.js';
import { LinkerService } from './linker.service.js';
import { ReposService } from './repos.service.js';
import { commitsFromPush, filesFromPush, linksFromEvent, runFromEvent, verifySignature, type Link } from './github.js';

const hookPath = (workspaceId: string) => `/v1/hooks/github/${workspaceId}`;

@Injectable()
export class GithubService {
  private readonly box = SecretBox.fromEnv();

  constructor(
    private readonly db: DbService,
    private readonly events: EventsService,
    private readonly picks: PicksService,
    private readonly audit: AuditService,
    private readonly repos: ReposService,
    private readonly linker: LinkerService,
  ) {}

  async settings(ctx: RequestContext) {
    const { rows } = await this.db.query('SELECT updated_by, updated_at FROM github_settings WHERE workspace_id = $1', [
      ctx.workspaceId,
    ]);
    return {
      serverReady: this.box !== null,
      configured: Boolean(rows[0]),
      webhookPath: hookPath(ctx.workspaceId),
      updatedBy: rows[0]?.updated_by ?? null,
      updatedAt: rows[0]?.updated_at ?? null,
    };
  }

  /** Makes a new webhook secret. It is shown once; paste it into GitHub. */
  async rotate(ctx: RequestContext) {
    if (!this.box) throw new ServiceUnavailableException('set TRACE_SECRET_KEY on the server to connect GitHub');
    const secret = randomBytes(24).toString('base64url');
    await this.db.query(
      `INSERT INTO github_settings (workspace_id, secret_enc, updated_by) VALUES ($1, $2, $3)
       ON CONFLICT (workspace_id) DO UPDATE SET secret_enc = $2, updated_by = $3, updated_at = now()`,
      [ctx.workspaceId, this.box.seal(secret), ctx.actor],
    );
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'github.secret_rotated' });
    // Webhooks Trace made itself get the new secret too; hand-made ones need it pasted in.
    const repositories = await this.repos.pushSecret(ctx.workspaceId, secret);
    return {
      ...(await this.settings(ctx)),
      secret,
      repositories,
      setup: 'In GitHub: repository Settings > Webhooks > Add webhook. Payload URL: your Trace address followed by webhookPath. '
        + 'Content type: application/json. Secret: this secret. Events: pull requests, pushes, branch or tag creation and deletion, '
        + 'workflow runs and deployment statuses (or send everything).',
    };
  }

  async disconnect(ctx: RequestContext) {
    await this.db.query('DELETE FROM github_settings WHERE workspace_id = $1', [ctx.workspaceId]);
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'github.disconnected' });
    return this.settings(ctx);
  }

  /** Handles one webhook delivery: checks the signature, then links PRs and commits to the items they name. */
  async receive(workspaceId: string, event: string, signature: string | undefined, raw: Buffer | undefined) {
    if (!this.box) throw new ServiceUnavailableException('GitHub links are off on this server');
    const { rows } = await this.db.query('SELECT secret_enc FROM github_settings WHERE workspace_id = $1', [workspaceId]);
    // Same answer for unknown workspaces and bad signatures, so the URL reveals nothing.
    if (!rows[0] || !raw || !verifySignature(this.box.open(rows[0].secret_enc), raw, signature)) {
      throw new UnauthorizedException('signature does not match');
    }
    let payload: any;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new BadRequestException('send the webhook with content type application/json');
    }
    await this.repos.recordDelivery(workspaceId, String(payload?.repository?.full_name ?? ''), event, payload?.organization?.login);
    if (event === 'ping') return { ok: true };

    // Remember which files each commit changed, for test picks.
    if (event === 'push') {
      for (const c of filesFromPush(payload)) await this.picks.recordCommit(workspaceId, c.sha, c.files);
    }

    const links = linksFromEvent(event, payload);
    // A build or deployment also belongs to every item whose linked commit it ran on.
    const run = runFromEvent(event, payload);
    if (run?.sha) {
      const { rows: bySha } = await this.db.query(
        `SELECT DISTINCT p.key || '-' || w.number AS ref FROM item_links l
         JOIN work_items w ON w.id = l.work_item_id JOIN projects p ON p.id = w.project_id
         WHERE p.workspace_id = $1 AND l.kind = 'commit' AND lower(l.external_id) = $2`,
        [workspaceId, run.sha],
      );
      for (const r of bySha) links.push({ ref: r.ref, ...run.link } as Link);
    }
    const { linked, shas: linkedShas } = await this.linker.apply(workspaceId, links);

    // Commits that name no item wait for a person to link them, helped by suggestions.
    let unlinked = 0;
    if (event === 'push') {
      for (const c of commitsFromPush(payload)) {
        if (linkedShas.has(c.sha)) {
          await this.db.query('DELETE FROM unlinked_commits WHERE workspace_id = $1 AND sha = $2 AND resolution IS NULL', [workspaceId, c.sha]);
          continue;
        }
        // Merge commits and bot noise are rarely work; skip "Merge branch" and "Merge pull request".
        if (/^Merge (branch|pull request|remote-tracking)/i.test(c.message)) continue;
        const { rowCount } = await this.db.query(
          `INSERT INTO unlinked_commits (workspace_id, sha, repo, branch, url, message, author, files)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (workspace_id, sha) DO NOTHING`,
          [workspaceId, c.sha, c.repo, c.branch, c.url, c.message, c.author, c.files],
        );
        unlinked += rowCount ?? 0;
      }
    }
    return { ok: true, linked, unlinked };
  }
}

@Controller()
export class GithubController {
  constructor(private readonly github: GithubService) {}

  @Get('integrations/github')
  settings(@Ctx() ctx: RequestContext) {
    return this.github.settings(ctx);
  }

  @MinRole('admin')
  @Put('integrations/github')
  rotate(@Ctx() ctx: RequestContext) {
    return this.github.rotate(ctx);
  }

  @MinRole('admin')
  @Delete('integrations/github')
  disconnect(@Ctx() ctx: RequestContext) {
    return this.github.disconnect(ctx);
  }

  /** GitHub calls this; it proves itself with the HMAC signature, not a Trace token. */
  @Public()
  @Post('hooks/github/:workspaceId')
  @HttpCode(200)
  receive(
    @Param('workspaceId', new ParseUUIDPipe()) workspaceId: string,
    @Headers('x-github-event') event: string,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Req() req: RawBodyRequest<Request>,
  ) {
    return this.github.receive(workspaceId, event ?? '', signature, req.rawBody);
  }
}

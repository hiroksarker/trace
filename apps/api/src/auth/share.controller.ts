import { Body, Controller, Get, NotFoundException, Put } from '@nestjs/common';
import { IsBoolean } from 'class-validator';
import { AuditService } from '../audit/audit.service.js';
import { canControlTunnels, readTunnel, setTunnel } from '../github/repos.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { MinRole, PeopleOnly } from './auth.guard.js';

class TunnelDto {
  @IsBoolean() on!: boolean;
}

/**
 * Trace's share tunnel (the `share` service in docker-compose.yml): a public https address that
 * opens the whole app, so people can use Trace from another computer. Signing in is still required.
 * In the Mac app, this and the tunnel for GitHub's webhooks are turned on and off here.
 */
@Controller()
export class ShareController {
  constructor(private readonly audit: AuditService) {}

  /** The shared address: `off` when the share tunnel isn't running, `starting` until it has one. */
  @Get('server/share')
  async share() {
    return { ...(await readTunnel(process.env.TRACE_SHARE_METRICS)), control: canControlTunnels() };
  }

  /** Opens the whole app to the internet, so only an owner may. */
  @PeopleOnly() @MinRole('owner') @Put('server/share')
  setShare(@Ctx() ctx: RequestContext, @Body() dto: TunnelDto) {
    return this.set(ctx, 'share', dto.on);
  }

  /** The address GitHub posts to; nothing else can be reached through it. */
  @PeopleOnly() @MinRole('admin') @Put('server/webhook-tunnel')
  setHooks(@Ctx() ctx: RequestContext, @Body() dto: TunnelDto) {
    return this.set(ctx, 'hooks', dto.on);
  }

  private async set(ctx: RequestContext, name: 'hooks' | 'share', on: boolean) {
    if (!canControlTunnels()) throw new NotFoundException('start this tunnel where Trace runs');
    await setTunnel(name, on);
    await this.audit.record({ workspaceId: ctx.workspaceId, action: on ? 'tunnel.opened' : 'tunnel.closed', target: name });
    return { on };
  }
}

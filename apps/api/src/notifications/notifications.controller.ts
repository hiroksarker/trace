import { BadRequestException, Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { hiddenKey } from '../access/access.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { DbService } from '../db/db.service.js';

class ListQuery {
  /** "true" lists only what the caller has not read. */
  @IsOptional() @IsIn(['true', 'false']) unread?: string;
  /** An ISO time: list what came before it, for the next page. */
  @IsOptional() @IsString() before?: string;
  @IsOptional() @Matches(/^\d{1,3}$/) limit?: string;
}

class ReadAllDto {
  /** Read only this item's notifications, such as WEB-12. */
  @IsOptional() @Matches(/^[A-Za-z][A-Za-z0-9]{1,9}-\d+$/) ref?: string;
}

class SettingsDto {
  @IsOptional() @IsBoolean() email?: boolean;
  /** An IANA zone such as Asia/Dhaka, so "overdue" turns at the person's own midnight. */
  @IsOptional() @IsString() @MaxLength(64) timeZone?: string;
}

/** Whether this server can send email; the notifier sends it, from the same SMTP_URL. */
const emailReady = () => !!process.env.SMTP_URL;

/**
 * Each person's inbox. The notifier fills it from every change to an item they are on (assignee,
 * QA assignee, reporter or a star) and from due dates that pass, so nothing depends on being
 * online when it happened: the inbox is the record, and the live push and email are extras.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly db: DbService) {}

  /** News from a project someone has since been taken out of stays hidden, titles and all. */
  private visible(ctx: RequestContext, workspace: string) {
    return `NOT ${hiddenKey(ctx.userId, workspace, "payload->>'projectKey'")}`;
  }

  async list(ctx: RequestContext, unreadOnly: boolean, before: string | null, limit: number) {
    if (before && Number.isNaN(Date.parse(before))) throw new BadRequestException('before must be a time');
    const { rows } = await this.db.query(
      `SELECT id, kind, title, payload, created_at, read_at, email_status, email_error
         FROM notifications
        WHERE user_id = $1 AND ($2::boolean IS FALSE OR read_at IS NULL)
          AND ($3::timestamptz IS NULL OR created_at < $3)
          AND ${this.visible(ctx, '$5')}
        ORDER BY created_at DESC, id DESC LIMIT $4`,
      [ctx.userId, unreadOnly, before, limit + 1, ctx.workspaceId],
    );
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    return {
      notifications: page.map((r) => ({
        id: r.id, kind: r.kind, title: r.title, ref: r.payload?.ref ?? null, releaseId: r.payload?.releaseId ?? null, projectKey: r.payload?.projectKey ?? null,
        actor: r.payload?.actor ?? null, at: r.created_at, read: r.read_at !== null,
        email: r.email_status, emailError: r.email_error,
      })),
      next: more ? page[page.length - 1].created_at : null,
      unread: await this.unread(ctx),
    };
  }

  async unread(ctx: RequestContext): Promise<number> {
    const { rows } = await this.db.query(
      `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL AND ${this.visible(ctx, '$2')}`,
      [ctx.userId, ctx.workspaceId],
    );
    return rows[0].n;
  }

  async read(ctx: RequestContext, id: string, read: boolean) {
    await this.db.query(
      `UPDATE notifications SET read_at = CASE WHEN $3 THEN COALESCE(read_at, now()) END WHERE id = $1 AND user_id = $2`,
      [id, ctx.userId, read],
    );
    return { unread: await this.unread(ctx) };
  }

  /** Marks everything read, or only what is about one item (opening an item reads its news). */
  async readAll(ctx: RequestContext, ref?: string) {
    await this.db.query(
      `UPDATE notifications SET read_at = now()
        WHERE user_id = $1 AND read_at IS NULL AND ($2::text IS NULL OR payload->>'ref' = $2)`,
      [ctx.userId, ref ? ref.toUpperCase() : null],
    );
    return { unread: await this.unread(ctx) };
  }

  async settings(ctx: RequestContext) {
    const { rows } = await this.db.query('SELECT notify_email, time_zone FROM users WHERE id = $1', [ctx.userId]);
    return { email: rows[0]?.notify_email ?? true, timeZone: rows[0]?.time_zone ?? null, emailReady: emailReady() };
  }

  async setSettings(ctx: RequestContext, dto: SettingsDto) {
    if (dto.timeZone !== undefined) {
      const { rows } = await this.db.query('SELECT 1 FROM pg_timezone_names WHERE name = $1', [dto.timeZone]);
      if (!rows[0]) throw new BadRequestException(`"${dto.timeZone}" is not a time zone`);
    }
    await this.db.query(
      `UPDATE users SET notify_email = COALESCE($2, notify_email), time_zone = COALESCE($3, time_zone) WHERE id = $1`,
      [ctx.userId, dto.email ?? null, dto.timeZone ?? null],
    );
    // Turning email off stops what is still waiting to go out.
    if (dto.email === false) {
      await this.db.query(`UPDATE notifications SET email_status = 'none' WHERE user_id = $1 AND email_status = 'pending'`, [ctx.userId]);
    }
    return this.settings(ctx);
  }
}

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notes: NotificationsService) {}

  @Get()
  list(@Ctx() ctx: RequestContext, @Query() q: ListQuery) {
    return this.notes.list(ctx, q.unread === 'true', q.before ?? null, Math.min(Math.max(Number(q.limit) || 30, 1), 100));
  }

  @Get('unread')
  async unread(@Ctx() ctx: RequestContext) {
    return { unread: await this.notes.unread(ctx) };
  }

  @Post(':id/read')
  read(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.notes.read(ctx, id, true);
  }

  @Post(':id/unread')
  markUnread(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.notes.read(ctx, id, false);
  }

  /** Body `{"ref":"WEB-12"}` reads only that item's notifications. */
  @Post('read-all')
  readAll(@Ctx() ctx: RequestContext, @Body() body: ReadAllDto) {
    return this.notes.readAll(ctx, body.ref);
  }

  @Get('settings')
  settings(@Ctx() ctx: RequestContext) {
    return this.notes.settings(ctx);
  }

  @Put('settings')
  setSettings(@Ctx() ctx: RequestContext, @Body() dto: SettingsDto) {
    return this.notes.setSettings(ctx, dto);
  }
}

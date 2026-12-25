import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { Perm, ProjectFrom } from '../access/permissions.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { LINK_CATEGORIES } from './page.js';
import { ReleasePageService } from './release-page.service.js';

const LINK_STATUSES = ['todo', 'in_progress', 'done'];

export class ApproverDto {
  @IsUUID() userId!: string;
}
export class DecisionDto {
  /** "pending" takes the answer back. */
  @IsIn(['approved', 'declined', 'pending']) status!: 'approved' | 'declined' | 'pending';
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
export class AddLinkDto {
  @IsString() @Length(1, 2000) url!: string;
  @IsOptional() @IsString() @MaxLength(200) title?: string;
  @IsIn(LINK_CATEGORIES as unknown as string[]) category!: string;
  @IsOptional() @IsIn(LINK_STATUSES) status?: string;
}
export class UpdateLinkDto {
  @IsOptional() @IsString() @Length(1, 2000) url?: string;
  @IsOptional() @IsString() @Length(1, 200) title?: string;
  @IsOptional() @IsIn(LINK_CATEGORIES as unknown as string[]) category?: string;
  @IsOptional() @IsIn(LINK_STATUSES) status?: string;
}
export class SummaryDto {
  @IsOptional() @IsBoolean() useAi?: boolean;
}

const Id = () => Param('id', new ParseUUIDPipe());

@Controller('releases/:id')
export class ReleasePageController {
  constructor(private readonly page: ReleasePageService) {}

  @ProjectFrom('release')
  @Get()
  get(@Ctx() ctx: RequestContext, @Id() id: string) {
    return this.page.get(ctx, id);
  }

  @ProjectFrom('release')
  @Get('items')
  items(@Ctx() ctx: RequestContext, @Id() id: string) {
    return this.page.items(ctx, id);
  }

  @ProjectFrom('release')
  @Get('history')
  history(@Ctx() ctx: RequestContext, @Id() id: string) {
    return this.page.history(ctx, id);
  }

  @ProjectFrom('release') @Perm('manage_releases')
  @Post('approvers')
  addApprover(@Ctx() ctx: RequestContext, @Id() id: string, @Body() dto: ApproverDto) {
    return this.page.addApprover(ctx, id, dto.userId);
  }

  @ProjectFrom('release') @Perm('manage_releases')
  @Delete('approvers/:userId')
  removeApprover(@Ctx() ctx: RequestContext, @Id() id: string, @Param('userId', new ParseUUIDPipe()) userId: string) {
    return this.page.removeApprover(ctx, id, userId);
  }

  /** The caller's own answer, when they are an approver. */
  @ProjectFrom('release') @Perm('browse')
  @Put('approval')
  decide(@Ctx() ctx: RequestContext, @Id() id: string, @Body() dto: DecisionDto) {
    return this.page.decide(ctx, id, dto.status, dto.note);
  }

  @ProjectFrom('release') @Perm('manage_releases')
  @Post('links')
  addLink(@Ctx() ctx: RequestContext, @Id() id: string, @Body() dto: AddLinkDto) {
    return this.page.addLink(ctx, id, dto);
  }

  @ProjectFrom('release') @Perm('manage_releases')
  @Patch('links/:linkId')
  updateLink(@Ctx() ctx: RequestContext, @Id() id: string, @Param('linkId', new ParseUUIDPipe()) linkId: string, @Body() dto: UpdateLinkDto) {
    return this.page.updateLink(ctx, id, linkId, dto);
  }

  @ProjectFrom('release') @Perm('manage_releases')
  @Delete('links/:linkId')
  removeLink(@Ctx() ctx: RequestContext, @Id() id: string, @Param('linkId', new ParseUUIDPipe()) linkId: string) {
    return this.page.removeLink(ctx, id, linkId);
  }

  @ProjectFrom('release') @Perm('browse')
  @Post('summary')
  summary(@Ctx() ctx: RequestContext, @Id() id: string, @Body() dto: SummaryDto) {
    return this.page.summary(ctx, id, dto.useAi ?? false);
  }
}

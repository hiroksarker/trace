import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { IsOptional, IsString, Length, Matches } from 'class-validator';
import { MinRole, PeopleOnly } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { GroupsService } from './groups.service.js';

export class CreateGroupDto {
  @IsString() @Length(1, 60) @Matches(/\S/, { message: 'name must not be blank' }) name!: string;
  @IsOptional() @IsString() @Length(0, 300) description?: string;
}

export class UpdateGroupDto {
  @IsOptional() @IsString() @Length(1, 60) @Matches(/\S/, { message: 'name must not be blank' }) name?: string;
  @IsOptional() @IsString() @Length(0, 300) description?: string;
}

/** Settings > People: groups, and who can open which project. */
@Controller()
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  /** The workspace's groups. Who is in them shows only to admins. */
  @Get('groups')
  list(@Ctx() ctx: RequestContext) {
    return this.groups.list(ctx);
  }

  @PeopleOnly() @MinRole('admin') @Post('groups')
  create(@Ctx() ctx: RequestContext, @Body() dto: CreateGroupDto) {
    return this.groups.create(ctx, dto.name, dto.description);
  }

  @PeopleOnly() @MinRole('admin') @Patch('groups/:id')
  update(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateGroupDto) {
    return this.groups.update(ctx, id, dto);
  }

  @PeopleOnly() @MinRole('admin') @Delete('groups/:id')
  remove(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.groups.remove(ctx, id);
  }

  @PeopleOnly() @MinRole('admin') @Put('groups/:id/members/:userId')
  addMember(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string, @Param('userId', new ParseUUIDPipe()) userId: string) {
    return this.groups.addMember(ctx, id, userId);
  }

  @PeopleOnly() @MinRole('admin') @Delete('groups/:id/members/:userId')
  removeMember(@Ctx() ctx: RequestContext, @Param('id', new ParseUUIDPipe()) id: string, @Param('userId', new ParseUUIDPipe()) userId: string) {
    return this.groups.removeMember(ctx, id, userId);
  }

  /** Every person against every project the caller administers, with the role and the rule that gives it. */
  @MinRole('admin') @Get('access')
  overview(@Ctx() ctx: RequestContext) {
    return this.groups.overview(ctx);
  }
}

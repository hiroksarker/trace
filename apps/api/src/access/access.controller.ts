import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsIn, IsISO8601, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { Ctx, type RequestContext } from '../common/context.js';
import { AccessService } from './access.service.js';
import { Perm, PERMISSIONS, type Permission } from './permissions.js';

export class SetAccessDto {
  /** `open`: every workspace member gets the default role. `private`: only the project's members get in. */
  @IsOptional() @IsIn(['open', 'private']) access?: 'open' | 'private';
  @IsOptional() @IsUUID() defaultRoleId?: string;
}

export class GrantDto {
  @IsUUID() roleId!: string;
  /** When the access ends. Null means never; left out keeps the date it has. */
  @IsOptional() @IsISO8601({ strict: true }) expiresAt?: string | null;
}

export class CopyAccessDto {
  /** The key of the project to copy from. */
  @IsString() @Length(1, 20) from!: string;
}

export class RoleDto {
  @IsString() @Length(1, 60) name!: string;
  @IsOptional() @IsString() @Length(0, 300) description?: string;
  @IsArray() @ArrayMaxSize(PERMISSIONS.length) @IsIn(PERMISSIONS, { each: true }) permissions!: Permission[];
}

export class UpdateRoleDto {
  @IsOptional() @IsString() @Length(1, 60) name?: string;
  @IsOptional() @IsString() @Length(0, 300) description?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(PERMISSIONS.length) @IsIn(PERMISSIONS, { each: true }) permissions?: Permission[];
}

/** Project settings > Access: roles, their permissions, and the people in the project. */
@Controller('projects/:key/access')
export class AccessController {
  constructor(private readonly access: AccessService) {}

  @Get()
  get(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.access.get(ctx, key);
  }

  /** Whether someone can open the project, what they may do, and which rule decided. Without `userId`, yourself. */
  @Get('check')
  check(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query('userId', new ParseUUIDPipe({ optional: true })) userId?: string) {
    return this.access.check(ctx, key, userId ?? ctx.userId);
  }

  /** Makes this project's access the same as another's: open or private, roles, people and groups. */
  @Perm('administer')
  @Post('copy')
  copy(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CopyAccessDto) {
    return this.access.copy(ctx, key, dto.from);
  }

  @Perm('administer')
  @Put('groups/:groupId')
  setGroup(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('groupId', new ParseUUIDPipe()) groupId: string, @Body() dto: GrantDto) {
    return this.access.setGroup(ctx, key, groupId, dto);
  }

  @Perm('administer')
  @Delete('groups/:groupId')
  removeGroup(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('groupId', new ParseUUIDPipe()) groupId: string) {
    return this.access.removeGroup(ctx, key, groupId);
  }

  @Perm('administer')
  @Put()
  set(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: SetAccessDto) {
    return this.access.setAccess(ctx, key, dto);
  }

  @Perm('administer')
  @Put('members/:userId')
  setMember(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('userId', new ParseUUIDPipe()) userId: string, @Body() dto: GrantDto) {
    return this.access.setMember(ctx, key, userId, dto);
  }

  /** Shuts one person out, even of an open project or one their group is in. Removing them undoes it. */
  @Perm('administer')
  @Put('members/:userId/block')
  block(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('userId', new ParseUUIDPipe()) userId: string) {
    return this.access.block(ctx, key, userId);
  }

  @Perm('administer')
  @Delete('members/:userId')
  removeMember(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('userId', new ParseUUIDPipe()) userId: string) {
    return this.access.removeMember(ctx, key, userId);
  }

  @Perm('administer')
  @Post('roles')
  createRole(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: RoleDto) {
    return this.access.createRole(ctx, key, dto);
  }

  @Perm('administer')
  @Patch('roles/:id')
  updateRole(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateRoleDto) {
    return this.access.updateRole(ctx, key, id, dto);
  }

  @Perm('administer')
  @Delete('roles/:id')
  removeRole(
    @Ctx() ctx: RequestContext,
    @Param('key') key: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('moveTo') moveTo?: string,
  ) {
    return this.access.removeRole(ctx, key, id, moveTo);
  }
}

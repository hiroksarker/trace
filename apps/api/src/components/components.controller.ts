import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { IsOptional, IsString, IsUUID, Length, ValidateIf } from 'class-validator';
import { Ctx, type RequestContext } from '../common/context.js';
import { ComponentsService } from './components.service.js';

export class CreateComponentDto {
  @IsString() @Length(1, 80) name!: string;
  @IsOptional() @IsString() @Length(0, 2000) description?: string;
  /** The member who gets new items in this component that nobody was assigned. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() leadId?: string | null;
}

export class UpdateComponentDto {
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsString() @Length(0, 2000) description?: string;
  /** `null` clears the lead. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() leadId?: string | null;
}

export class RemoveComponentQuery {
  /** Another component (id or name) that this one's items move to. */
  @IsOptional() @IsString() @Length(1, 80) moveTo?: string;
}

/** A project's components, A to Z, with how many items each has. */
@Controller('projects/:key/components')
export class ComponentsController {
  constructor(private readonly components: ComponentsService) {}

  @Get()
  list(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.components.list(ctx, key);
  }

  @Perm('administer')
  @Post()
  create(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CreateComponentDto) {
    return this.components.create(ctx, key, dto);
  }

  @Perm('administer')
  @Patch(':id')
  update(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string, @Body() dto: UpdateComponentDto) {
    return this.components.update(ctx, key, id, dto);
  }

  @Perm('administer')
  @Delete(':id')
  remove(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string, @Query() q: RemoveComponentQuery) {
    return this.components.remove(ctx, key, id, q.moveTo);
  }
}

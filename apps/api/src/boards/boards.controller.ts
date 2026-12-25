import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { Perm } from '../access/permissions.js';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, Max, Min, IsString, Length, ValidateIf, ValidateNested } from 'class-validator';
import { Ctx, type RequestContext } from '../common/context.js';
import { BOARD_MODES, BoardsService, MAX_COLUMNS, type BoardMode } from './boards.service.js';

export class BoardColumnDto {
  @IsString() @Length(1, 40) name!: string;
  /** Status ids or names; a status goes in one column. */
  @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) states!: string[];
  /** The most cards the column should hold; the board warns past it. null for none. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(0) @Max(999) wip?: number | null;
}

export class CreateBoardDto {
  @IsString() @Length(1, 80) name!: string;
  /** TQL inside the project, such as `component = Payments`; empty shows all its work. */
  @IsOptional() @IsString() @Length(0, 2000) query?: string;
  /** scrum (the running sprint) or kanban (open work whatever the sprint). */
  @IsOptional() @IsIn(BOARD_MODES) mode?: BoardMode;
  /** Leave out or send null for one column per status. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsArray() @ArrayMaxSize(MAX_COLUMNS)
  @ValidateNested({ each: true }) @Type(() => BoardColumnDto)
  columns?: BoardColumnDto[] | null;
}

export class UpdateBoardDto {
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsString() @Length(0, 2000) query?: string;
  @IsOptional() @IsIn(BOARD_MODES) mode?: BoardMode;
  /** Its place in the list, from 0; the first board is the one the board page opens. */
  @IsOptional() @IsInt() @Min(0) @Max(1000) position?: number;
  /** null goes back to one column per status. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsArray() @ArrayMaxSize(MAX_COLUMNS)
  @ValidateNested({ each: true }) @Type(() => BoardColumnDto)
  columns?: BoardColumnDto[] | null;
}

/** A project's boards. `:id` also takes a board's name. */
@Controller('projects/:key/boards')
export class BoardsController {
  constructor(private readonly boards: BoardsService) {}

  @Get()
  list(@Ctx() ctx: RequestContext, @Param('key') key: string) {
    return this.boards.list(ctx, key);
  }

  @Get(':id')
  get(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string) {
    return this.boards.get(ctx, key, id);
  }

  @Perm('administer')
  @Post()
  create(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() dto: CreateBoardDto) {
    return this.boards.create(ctx, key, dto);
  }

  @Perm('administer')
  @Patch(':id')
  update(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string, @Body() dto: UpdateBoardDto) {
    return this.boards.update(ctx, key, id, dto);
  }

  @Perm('administer')
  @Delete(':id')
  remove(@Ctx() ctx: RequestContext, @Param('key') key: string, @Param('id') id: string) {
    return this.boards.remove(ctx, key, id);
  }
}

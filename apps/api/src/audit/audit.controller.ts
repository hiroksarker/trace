import { Controller, Get, Header, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { MinRole } from '../auth/auth.guard.js';
import { Ctx, type RequestContext } from '../common/context.js';
import { AuditService } from './audit.service.js';

class AuditQuery {
  /** An action such as `auth.login`, or a group such as `member`. */
  @IsOptional() @IsString() @Length(1, 60) action?: string;
  @IsOptional() @IsString() @Length(1, 200) actor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) before?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) limit?: number;
}

/** The workspace audit log. Admins only. */
@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @MinRole('admin') @Get()
  list(@Ctx() ctx: RequestContext, @Query() q: AuditQuery) {
    return this.audit.list(ctx, q);
  }

  @MinRole('admin') @Get('export.csv') @Header('content-type', 'text/csv; charset=utf-8')
  @Header('content-disposition', 'attachment; filename="trace-audit.csv"')
  export(@Ctx() ctx: RequestContext, @Query() q: AuditQuery) {
    return this.audit.csv(ctx, q);
  }
}

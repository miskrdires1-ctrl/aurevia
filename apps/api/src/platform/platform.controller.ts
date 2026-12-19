import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { TenantStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { AuthUser, AuthenticatedRequest, CurrentUser, PlatformAdminOnly, Public } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import { UpdateTenantStatusDto } from './dto/platform.dto';
import { PlatformService } from './platform.service';

class ListTenantsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED', 'ARCHIVED'])
  status?: TenantStatus;
}

@ApiTags('platform')
@Controller()
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Public()
  @Get('plans')
  @ApiOperation({ summary: 'List active subscription plans (public pricing)' })
  plans() {
    return this.platform.listActivePlans();
  }

  @ApiBearerAuth()
  @PlatformAdminOnly()
  @Get('platform/overview')
  @ApiOperation({ summary: 'Platform-wide overview (tenants, subscriptions, MRR)' })
  overview() {
    return this.platform.overview();
  }

  @ApiBearerAuth()
  @PlatformAdminOnly()
  @Get('platform/tenants')
  @ApiOperation({ summary: 'List all tenants with subscription info' })
  tenants(@Query() query: ListTenantsQueryDto) {
    return this.platform.listTenants({ page: query.page, pageSize: query.pageSize, search: query.search, status: query.status });
  }

  @ApiBearerAuth()
  @PlatformAdminOnly()
  @Patch('platform/tenants/:id/status')
  @ApiOperation({ summary: 'Suspend, reactivate or archive a tenant' })
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTenantStatusDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.platform.updateTenantStatus(id, dto.status, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

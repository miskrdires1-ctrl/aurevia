import { Body, Controller, Get, Patch, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedRequest, CurrentUser, CurrentTenant, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import { UpdateTenantDto } from './dto/tenant.dto';
import { TenantsService } from './tenants.service';

@ApiTags('tenants')
@ApiBearerAuth()
@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  @Get('current')
  @RequirePermissions('settings:read')
  @ApiOperation({ summary: 'Current business settings, subscription and usage counts' })
  getCurrent(@CurrentTenant() tenantId: string) {
    return this.tenants.getCurrent(tenantId);
  }

  @Patch('current')
  @RequirePermissions('settings:update')
  @ApiOperation({ summary: 'Update business settings (currency, tax, service charge, locale, timezone...)' })
  updateCurrent(
    @CurrentTenant() tenantId: string,
    @Body() dto: UpdateTenantDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.tenants.updateCurrent(tenantId, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

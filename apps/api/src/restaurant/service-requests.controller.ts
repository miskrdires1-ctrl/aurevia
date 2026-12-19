import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedRequest, CurrentTenant, CurrentUser, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import { ListServiceRequestsQueryDto, UpdateServiceRequestDto } from './dto/order.dto';
import { ServiceRequestsService } from './service-requests.service';

@ApiTags('service-requests')
@ApiBearerAuth()
@Controller('service-requests')
export class ServiceRequestsController {
  constructor(private readonly requests: ServiceRequestsService) {}

  @Get()
  @RequirePermissions('orders:read')
  @ApiOperation({ summary: 'List guest service requests (call waiter, bill, assistance, feedback)' })
  list(@CurrentTenant() tenantId: string, @Query() query: ListServiceRequestsQueryDto) {
    return this.requests.list(tenantId, query);
  }

  @Patch(':id')
  @RequirePermissions('orders:update')
  @ApiOperation({ summary: 'Acknowledge, resolve or close a service request' })
  update(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateServiceRequestDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.requests.update(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

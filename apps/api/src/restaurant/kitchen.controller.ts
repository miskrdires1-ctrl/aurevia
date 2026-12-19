import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedRequest, CurrentTenant, CurrentUser, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import { ListTicketsQueryDto, UpdateTicketDto, UpdateTicketStatusDto } from './dto/order.dto';
import { CreateStationDto, UpdateStationDto } from './dto/service.dto';
import { KitchenService } from './kitchen.service';

@ApiTags('kitchen')
@ApiBearerAuth()
@Controller('kitchen')
export class KitchenController {
  constructor(private readonly kitchen: KitchenService) {}

  @Get('stations')
  @RequirePermissions('kitchen:read')
  @ApiQuery({ name: 'branchId', required: false })
  @ApiOperation({ summary: 'List kitchen stations with active ticket counts' })
  listStations(@CurrentTenant() tenantId: string, @Query('branchId') branchId?: string) {
    return this.kitchen.listStations(tenantId, branchId || undefined);
  }

  @Post('stations')
  @RequirePermissions('menu:update')
  @ApiOperation({ summary: 'Create a kitchen station' })
  createStation(@CurrentTenant() tenantId: string, @Body() dto: CreateStationDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.kitchen.createStation(tenantId, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Patch('stations/:id')
  @RequirePermissions('menu:update')
  @ApiOperation({ summary: 'Update a kitchen station' })
  updateStation(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateStationDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.kitchen.updateStation(tenantId, id, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Delete('stations/:id')
  @RequirePermissions('menu:update')
  @ApiOperation({ summary: 'Delete an unused kitchen station' })
  deleteStation(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.kitchen.deleteStation(tenantId, id, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Get('tickets')
  @RequirePermissions('kitchen:read')
  @ApiOperation({ summary: 'List kitchen tickets (active queue by default; filter by branch, station, status)' })
  listTickets(@CurrentTenant() tenantId: string, @Query() query: ListTicketsQueryDto) {
    return this.kitchen.listTickets(tenantId, query);
  }

  @Patch('tickets/:id/status')
  @RequirePermissions('kitchen:update')
  @ApiOperation({ summary: 'Advance a kitchen ticket (QUEUED → PREPARING → READY → COMPLETED)' })
  updateTicketStatus(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTicketStatusDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kitchen.updateTicketStatus(tenantId, id, dto.status, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Patch('tickets/:id/priority')
  @RequirePermissions('kitchen:update')
  @ApiOperation({ summary: 'Set ticket priority (NORMAL, HIGH, URGENT)' })
  updateTicketPriority(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTicketDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kitchen.updateTicketPriority(tenantId, id, dto.priority, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

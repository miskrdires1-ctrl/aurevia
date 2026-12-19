import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedRequest, CurrentTenant, CurrentUser, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import { CreateOrderDto, ListOrdersQueryDto, UpdateOrderStatusDto } from './dto/order.dto';
import { OrdersService } from './orders.service';

@ApiTags('orders')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @RequirePermissions('orders:read')
  @ApiOperation({ summary: 'List orders (paginated, filterable by branch, status, table, date, search)' })
  list(@CurrentTenant() tenantId: string, @Query() query: ListOrdersQueryDto) {
    return this.orders.list(tenantId, query);
  }

  @Post()
  @RequirePermissions('orders:create')
  @ApiOperation({ summary: 'Create a waiter order (server-side pricing, confirmed immediately, sent to kitchen)' })
  create(@CurrentTenant() tenantId: string, @Body() dto: CreateOrderDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.orders.createStaffOrder(tenantId, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Get(':id')
  @RequirePermissions('orders:read')
  @ApiOperation({ summary: 'Order detail with items, status history and kitchen tickets' })
  get(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.get(tenantId, id);
  }

  @Patch(':id/status')
  @RequirePermissions('orders:update')
  @ApiOperation({ summary: 'Advance or cancel an order (cancellation additionally requires orders:cancel and a reason)' })
  changeStatus(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOrderStatusDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.orders.changeStatus(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

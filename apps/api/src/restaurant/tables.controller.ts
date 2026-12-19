import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedRequest, CurrentTenant, CurrentUser, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import { CreateTableDto, CreateWaiterAssignmentDto, UpdateTableDto, UpdateTableStatusDto } from './dto/service.dto';
import { TablesService } from './tables.service';

@ApiTags('tables')
@ApiBearerAuth()
@Controller('tables')
export class TablesController {
  constructor(private readonly tables: TablesService) {}

  @Get()
  @RequirePermissions('tables:read')
  @ApiQuery({ name: 'branchId', required: false })
  @ApiOperation({ summary: 'List tables with active QR codes, waiter and active orders' })
  list(@CurrentTenant() tenantId: string, @Query('branchId') branchId?: string) {
    return this.tables.list(tenantId, branchId || undefined);
  }

  @Post()
  @RequirePermissions('tables:update')
  @ApiOperation({ summary: 'Create a dining table' })
  create(@CurrentTenant() tenantId: string, @Body() dto: CreateTableDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.tables.create(tenantId, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Patch(':id/status')
  @RequirePermissions('tables:update')
  @ApiOperation({ summary: 'Change table status' })
  setStatus(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTableStatusDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.tables.setStatus(tenantId, id, dto.status, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Patch(':id')
  @RequirePermissions('tables:update')
  @ApiOperation({ summary: 'Update a dining table' })
  update(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTableDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.tables.update(tenantId, id, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Delete(':id')
  @RequirePermissions('tables:update')
  @ApiOperation({ summary: 'Remove a table (blocked while it has active orders)' })
  remove(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.tables.remove(tenantId, id, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

@ApiTags('waiter-assignments')
@ApiBearerAuth()
@Controller('waiter-assignments')
export class WaiterAssignmentsController {
  constructor(private readonly tables: TablesService) {}

  @Get()
  @RequirePermissions('orders:read')
  @ApiQuery({ name: 'branchId', required: false })
  @ApiQuery({ name: 'active', required: false, enum: ['true', 'false'] })
  @ApiOperation({ summary: 'List waiter assignments' })
  list(@CurrentTenant() tenantId: string, @Query('branchId') branchId?: string, @Query('active') active?: string) {
    return this.tables.listAssignments(tenantId, branchId || undefined, active !== 'false');
  }

  @Post()
  @RequirePermissions('orders:update')
  @ApiOperation({ summary: 'Assign a waiter to a table or an order' })
  assign(@CurrentTenant() tenantId: string, @Body() dto: CreateWaiterAssignmentDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.tables.assignWaiter(tenantId, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Delete(':id')
  @RequirePermissions('orders:update')
  @ApiOperation({ summary: 'End a waiter assignment' })
  end(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.tables.endAssignment(tenantId, id, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedRequest, CurrentTenant, CurrentUser, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import {
  ApplyDiscountDto,
  CloseShiftDto,
  CreateRegisterDto,
  ListBillsQueryDto,
  ListShiftsQueryDto,
  OpenShiftDto,
  SplitBillDto,
  UpdateRegisterDto,
} from './dto/finance.dto';
import { PosService } from './pos.service';

@ApiTags('pos')
@ApiBearerAuth()
@Controller('pos')
export class PosController {
  constructor(private readonly pos: PosService) {}

  // ── Registers ──

  @Get('registers')
  @RequirePermissions('finance:read')
  @ApiOperation({ summary: 'List cash registers with their currently open shift' })
  listRegisters(@CurrentTenant() tenantId: string, @Query('branchId', new ParseUUIDPipe({ optional: true })) branchId?: string) {
    return this.pos.listRegisters(tenantId, branchId);
  }

  @Post('registers')
  @RequirePermissions('finance:manage')
  @ApiOperation({ summary: 'Create a cash register for a branch' })
  createRegister(@CurrentTenant() tenantId: string, @Body() dto: CreateRegisterDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.pos.createRegister(tenantId, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Patch('registers/:id')
  @RequirePermissions('finance:manage')
  @ApiOperation({ summary: 'Rename or (de)activate a cash register' })
  updateRegister(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRegisterDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.pos.updateRegister(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  // ── Shifts ──

  @Get('shifts')
  @RequirePermissions('finance:read')
  @ApiOperation({ summary: 'List cashier shifts (paginated, filterable by branch, register and status)' })
  listShifts(@CurrentTenant() tenantId: string, @Query() query: ListShiftsQueryDto) {
    return this.pos.listShifts(tenantId, query);
  }

  @Get('shifts/current')
  @RequirePermissions('pos:use')
  @ApiOperation({ summary: 'The signed-in cashier’s open shift (null when none is open)' })
  currentShift(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthUser,
    @Query('branchId', new ParseUUIDPipe({ optional: true })) branchId?: string,
  ) {
    return this.pos.currentShift(tenantId, user, branchId);
  }

  @Post('shifts')
  @RequirePermissions('pos:use')
  @ApiOperation({ summary: 'Open a shift on a register with an opening cash float (one open shift per register and per cashier)' })
  openShift(@CurrentTenant() tenantId: string, @Body() dto: OpenShiftDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.pos.openShift(tenantId, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Get('shifts/:id')
  @RequirePermissions('finance:read')
  @ApiOperation({ summary: 'Shift detail with live expected totals per payment method and reconciliation' })
  getShift(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.pos.getShift(tenantId, id);
  }

  @Post('shifts/:id/close')
  @RequirePermissions('pos:use')
  @ApiOperation({ summary: 'Close a shift: counts cash and non-cash tenders, stores reconciliation records and variances' })
  closeShift(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CloseShiftDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.pos.closeShift(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  // ── Bills ──

  @Get('bills')
  @RequirePermissions('pos:use')
  @ApiOperation({ summary: 'List bills with outstanding balances (open = balance due, settled = fully paid)' })
  listBills(@CurrentTenant() tenantId: string, @Query() query: ListBillsQueryDto) {
    return this.pos.listBills(tenantId, query);
  }

  @Get('bills/:orderId')
  @RequirePermissions('pos:use')
  @ApiOperation({ summary: 'Bill detail: items, totals, payments, refunds and issued receipts' })
  getBill(@CurrentTenant() tenantId: string, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.pos.getBill(tenantId, orderId);
  }

  @Post('bills/:orderId/discount')
  @RequirePermissions('pos:discount')
  @ApiOperation({ summary: 'Apply (or clear) a flat discount on an unpaid bill; totals, service charge and tax are recalculated server-side' })
  applyDiscount(
    @CurrentTenant() tenantId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: ApplyDiscountDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.pos.applyDiscount(tenantId, orderId, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Post('bills/:orderId/split')
  @RequirePermissions('pos:use')
  @ApiOperation({ summary: 'Split selected item quantities onto a new bill (unpaid, undiscounted bills only)' })
  splitBill(
    @CurrentTenant() tenantId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: SplitBillDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.pos.splitBill(tenantId, orderId, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

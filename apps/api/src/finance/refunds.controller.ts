import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedRequest, CurrentTenant, CurrentUser, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import { CreateRefundDto, ListRefundsQueryDto, ProcessRefundDto, RejectRefundDto } from './dto/finance.dto';
import { RefundsService } from './refunds.service';

@ApiTags('refunds')
@ApiBearerAuth()
@Controller('refunds')
export class RefundsController {
  constructor(private readonly refunds: RefundsService) {}

  @Get()
  @RequirePermissions('finance:read')
  @ApiOperation({ summary: 'List refunds (paginated, filterable by status, payment, branch)' })
  list(@CurrentTenant() tenantId: string, @Query() query: ListRefundsQueryDto) {
    return this.refunds.list(tenantId, query);
  }

  @Post()
  @RequirePermissions('pos:refund')
  @ApiOperation({ summary: 'Request a refund against a completed payment (starts PENDING; moves no money yet)' })
  create(@CurrentTenant() tenantId: string, @Body() dto: CreateRefundDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.refunds.create(tenantId, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Get(':id')
  @RequirePermissions('finance:read')
  @ApiOperation({ summary: 'Refund detail' })
  get(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.refunds.get(tenantId, id);
  }

  @Post(':id/approve')
  @RequirePermissions('finance:refund')
  @ApiOperation({ summary: 'Approve a pending refund (must be a different user than the requester)' })
  approve(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.refunds.approve(tenantId, id, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Post(':id/reject')
  @RequirePermissions('finance:refund')
  @ApiOperation({ summary: 'Reject a pending refund' })
  reject(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectRefundDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.refunds.reject(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Post(':id/process')
  @RequirePermissions('finance:refund')
  @ApiOperation({ summary: 'Process an approved refund: cash from the processor’s open shift, or non-cash with the provider reversal reference. Posts the REFUND ledger entry and a refund receipt.' })
  process(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProcessRefundDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.refunds.process(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

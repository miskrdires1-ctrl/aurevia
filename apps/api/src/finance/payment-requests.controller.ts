import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AuthenticatedRequest, AuthUser, CurrentTenant, CurrentUser, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import {
  CancelPaymentRequestDto,
  CreatePaymentRequestDto,
  ListPaymentRequestsQueryDto,
  ReceivePaymentRequestDto,
  UploadPaymentProofDto,
} from './dto/finance.dto';
import { PaymentRequestsService } from './payment-requests.service';

@ApiTags('payment-requests')
@ApiBearerAuth()
@Controller('payment-requests')
export class PaymentRequestsController {
  constructor(private readonly requests: PaymentRequestsService) {}

  @Get()
  @RequirePermissions('orders:read')
  @ApiOperation({ summary: 'List guest payment requests (filter by order, branch, status). Visible to staff who can read orders.' })
  list(@CurrentTenant() tenantId: string, @Query() query: ListPaymentRequestsQueryDto) {
    return this.requests.list(tenantId, query);
  }

  @Post()
  @RequirePermissions('payments:create')
  @ApiOperation({ summary: 'Send the bill to the guest with the business’s Telebirr / BOA / CBE Birr / bank account numbers. Supersedes any earlier request still awaiting payment.' })
  send(@CurrentTenant() tenantId: string, @Body() dto: CreatePaymentRequestDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.requests.send(tenantId, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Get(':id')
  @RequirePermissions('orders:read')
  @ApiOperation({ summary: 'Payment request detail (channel snapshot, proof metadata, linked payment)' })
  get(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.requests.get(tenantId, id);
  }

  @Post(':id/receive')
  @RequirePermissions('payments:verify')
  @ApiOperation({ summary: 'Cashier confirms the guest’s money arrived: records and verifies the payment against the transaction reference, settles the bill and marks the request received.' })
  receive(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReceivePaymentRequestDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.requests.receive(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('payments:create')
  @ApiOperation({ summary: 'Cancel a payment request that is still awaiting payment' })
  cancel(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelPaymentRequestDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.requests.cancel(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Post(':id/proof')
  @RequirePermissions('orders:update')
  @ApiOperation({ summary: 'Waiter uploads a photo (base64 JPEG/PNG/WebP) of the guest’s transaction as proof for the cashier' })
  uploadProof(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UploadPaymentProofDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.requests.uploadProof(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Get(':id/proof')
  @RequirePermissions('orders:update')
  @ApiProduces('image/jpeg', 'image/png', 'image/webp')
  @ApiOperation({ summary: 'Download the transaction proof photo (authenticated, never public, never cached)' })
  async proof(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const file = await this.requests.proof(tenantId, id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.data);
  }
}

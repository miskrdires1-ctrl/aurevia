import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, RawBodyRequest, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthUser, AuthenticatedRequest, CurrentTenant, CurrentUser, Public, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import {
  CancelPaymentDto,
  CreatePaymentDto,
  ListPaymentsQueryDto,
  UpdateProviderDto,
  VerifyPaymentDto,
} from './dto/finance.dto';
import { PaymentsService } from './payments.service';
import { ProvidersService } from './providers.service';

@ApiTags('payments')
@ApiBearerAuth()
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly providers: ProvidersService,
  ) {}

  @Get()
  @RequirePermissions('payments:read')
  @ApiOperation({ summary: 'List payments (paginated, filterable by branch, status, method, order, shift, date)' })
  list(@CurrentTenant() tenantId: string, @Query() query: ListPaymentsQueryDto) {
    return this.payments.list(tenantId, query);
  }

  @Post()
  @RequirePermissions('payments:create')
  @ApiOperation({ summary: 'Record a payment against an order. Cash completes immediately (open shift required); bank transfer, Telebirr, CBE Birr and BOA await manual verification of the transaction reference; Card awaits a signed provider webhook.' })
  create(
    @CurrentTenant() tenantId: string,
    @Body() dto: CreatePaymentDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.payments.create(tenantId, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) }, idempotencyKey);
  }

  @Get('providers')
  @RequirePermissions('payments:read')
  @ApiOperation({ summary: 'Payment methods and provider configuration state (secrets and credentials are never returned)' })
  listProviders(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthUser) {
    return this.providers.list(tenantId, user.permissions.includes('finance:manage'));
  }

  @Put('providers/:code')
  @RequirePermissions('finance:manage')
  @ApiOperation({ summary: 'Enable/disable a payment provider and store its credentials + webhook signing secret (encrypted at rest)' })
  updateProvider(
    @CurrentTenant() tenantId: string,
    @Param('code') code: string,
    @Body() dto: UpdateProviderDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.providers.update(tenantId, code, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Public()
  @Post('webhooks/:provider/:key')
  @HttpCode(200)
  @ApiOperation({ summary: 'Provider webhook endpoint (public). Requires header x-aurevia-signature = hex HMAC-SHA256 of the raw body with the provider webhook secret. Deliveries are deduplicated on (provider, eventId).' })
  webhook(
    @Param('provider') provider: string,
    @Param('key') key: string,
    @Req() req: RawBodyRequest<Request>,
    @Body() body: unknown,
    @Headers('x-aurevia-signature') signature?: string,
    @Headers('x-signature') legacySignature?: string,
  ) {
    return this.payments.handleWebhook(provider, key, req.rawBody, body, signature ?? legacySignature);
  }

  @Get(':id')
  @RequirePermissions('payments:read')
  @ApiOperation({ summary: 'Payment detail with order balance, refunds and receipts' })
  get(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.get(tenantId, id);
  }

  @Post(':id/verify')
  @RequirePermissions('payments:verify')
  @ApiOperation({ summary: 'Confirm a pending manual payment (bank transfer, Telebirr, CBE Birr, BOA) against its transaction reference (card payments can only be confirmed by webhook)' })
  verify(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VerifyPaymentDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.payments.verify(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Post(':id/cancel')
  @RequirePermissions('payments:create')
  @ApiOperation({ summary: 'Cancel a pending payment that will not be completed' })
  cancel(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelPaymentDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.payments.cancel(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

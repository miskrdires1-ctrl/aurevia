import { BadRequestException, Body, Controller, Get, Headers, Param, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import { GuestCreateOrderDto, GuestServiceRequestDto } from './dto/order.dto';
import { GuestService } from './guest.service';
import type { Request } from 'express';

const PUBLIC_LIMIT = Number(process.env.THROTTLE_PUBLIC_LIMIT ?? 60);

/**
 * Public, token-scoped guest endpoints. The QR token identifies tenant, branch and table:
 * no tenant id is ever accepted from the guest client, and every query is executed under RLS
 * with the resolved tenant.
 */
@ApiTags('guest')
@Controller('guest')
export class GuestController {
  constructor(private readonly guest: GuestService) {}

  @Public()
  @Throttle({ default: { limit: PUBLIC_LIMIT, ttl: 60_000 } })
  @Get(':token')
  @ApiOperation({ summary: 'Resolve a QR token to business / table context' })
  session(@Param('token') token: string) {
    return this.guest.session(token);
  }

  @Public()
  @Throttle({ default: { limit: PUBLIC_LIMIT, ttl: 60_000 } })
  @Get(':token/menu')
  @ApiOperation({ summary: 'Guest menu for the branch behind this QR token (active items only)' })
  menu(@Param('token') token: string) {
    return this.guest.menu(token);
  }

  @Public()
  @Throttle({ default: { limit: PUBLIC_LIMIT, ttl: 60_000 } })
  @Post(':token/orders')
  @ApiOperation({ summary: 'Place a guest order (requires Idempotency-Key header; prices resolved server-side)' })
  createOrder(@Param('token') token: string, @Body() dto: GuestCreateOrderDto, @Headers('idempotency-key') idempotencyKey?: string) {
    if (!idempotencyKey || idempotencyKey.trim().length < 8 || idempotencyKey.trim().length > 100) {
      throw new BadRequestException('An Idempotency-Key header (8-100 characters) is required to place an order');
    }
    return this.guest.createOrder(token, dto, idempotencyKey.trim());
  }

  @Public()
  @Throttle({ default: { limit: PUBLIC_LIMIT, ttl: 60_000 } })
  @Get(':token/orders/:id')
  @ApiOperation({ summary: 'Track a guest order placed from this table / QR code' })
  trackOrder(@Param('token') token: string, @Param('id') id: string) {
    return this.guest.trackOrder(token, id);
  }

  @Public()
  @Throttle({ default: { limit: PUBLIC_LIMIT, ttl: 60_000 } })
  @Post(':token/service-requests')
  @ApiOperation({ summary: 'Call a waiter, request the bill, ask for assistance, send room-service request or feedback' })
  createServiceRequest(@Param('token') token: string, @Body() dto: GuestServiceRequestDto, @Req() req: Request) {
    return this.guest.createServiceRequest(token, dto, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

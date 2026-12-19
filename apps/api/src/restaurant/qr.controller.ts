import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedRequest, CurrentTenant, CurrentUser, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import { CreateQrCodeDto, ListQrCodesQueryDto } from './dto/service.dto';
import { QrService } from './qr.service';

@ApiTags('qr-codes')
@ApiBearerAuth()
@Controller('qr-codes')
export class QrController {
  constructor(private readonly qr: QrService) {}

  @Get()
  @RequirePermissions('qr:read')
  @ApiOperation({ summary: 'List QR codes (active by default)' })
  list(@CurrentTenant() tenantId: string, @Query() query: ListQrCodesQueryDto) {
    return this.qr.list(tenantId, query);
  }

  @Post()
  @RequirePermissions('qr:create')
  @ApiOperation({ summary: 'Generate a QR code for a table or room' })
  create(@CurrentTenant() tenantId: string, @Body() dto: CreateQrCodeDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.qr.create(tenantId, dto, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Post(':id/revoke')
  @RequirePermissions('qr:revoke')
  @ApiOperation({ summary: 'Revoke a QR code (token becomes invalid immediately)' })
  revoke(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.qr.revoke(tenantId, id, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Post(':id/rotate')
  @RequirePermissions('qr:revoke')
  @ApiOperation({ summary: 'Rotate a QR code: revoke the old token and issue a new one for the same target' })
  rotate(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.qr.rotate(tenantId, id, user.userId, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

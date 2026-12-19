import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, RequirePermissions } from '../common/auth.types';
import { ListReceiptsQueryDto } from './dto/finance.dto';
import { ReceiptsService } from './receipts.service';

@ApiTags('receipts')
@ApiBearerAuth()
@Controller('receipts')
export class ReceiptsController {
  constructor(private readonly receipts: ReceiptsService) {}

  @Get()
  @RequirePermissions('payments:read')
  @ApiOperation({ summary: 'List issued receipts (append-only, numbered RCP-000001…)' })
  list(@CurrentTenant() tenantId: string, @Query() query: ListReceiptsQueryDto) {
    return this.receipts.list(tenantId, query);
  }

  @Get(':id')
  @RequirePermissions('payments:read')
  @ApiOperation({ summary: 'Receipt detail with the immutable rendered snapshot' })
  get(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.receipts.get(tenantId, id);
  }
}

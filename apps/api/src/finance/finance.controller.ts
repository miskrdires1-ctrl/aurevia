import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, RequirePermissions } from '../common/auth.types';
import { ListLedgerQueryDto, ReportQueryDto } from './dto/finance.dto';
import { LedgerService } from './ledger.service';
import { ReportsService } from './reports.service';

@ApiTags('finance')
@ApiBearerAuth()
@Controller('finance')
export class FinanceController {
  constructor(
    private readonly reports: ReportsService,
    private readonly ledger: LedgerService,
  ) {}

  @Get('reports')
  @RequirePermissions('reports:read')
  @ApiOperation({ summary: 'Sales, collections, refunds, outstanding balances, expenses and profit overview for a UTC date range (max 366 days), with per-day and per-branch breakdowns and definitions' })
  overview(@CurrentTenant() tenantId: string, @Query() query: ReportQueryDto) {
    return this.reports.overview(tenantId, query);
  }

  @Get('ledger')
  @RequirePermissions('finance:read')
  @ApiOperation({ summary: 'Append-only financial ledger (sales, payments, refunds, expenses, adjustments)' })
  ledgerList(@CurrentTenant() tenantId: string, @Query() query: ListLedgerQueryDto) {
    return this.ledger.list(tenantId, query);
  }
}

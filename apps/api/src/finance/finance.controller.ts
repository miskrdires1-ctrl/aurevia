import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentTenant, CurrentUser, RequirePermissions } from '../common/auth.types';
import { ListLedgerQueryDto, ReportQueryDto } from './dto/finance.dto';
import { KpiService } from './kpi.service';
import { LedgerService } from './ledger.service';
import { ReportsService } from './reports.service';

@ApiTags('finance')
@ApiBearerAuth()
@Controller('finance')
export class FinanceController {
  constructor(
    private readonly reports: ReportsService,
    private readonly ledger: LedgerService,
    private readonly kpiService: KpiService,
  ) {}

  @Get('reports')
  @RequirePermissions('reports:read')
  @ApiOperation({ summary: 'Sales, collections, refunds, outstanding balances, expenses and profit overview for a UTC date range (max 366 days), with per-day and per-branch breakdowns and definitions' })
  overview(@CurrentTenant() tenantId: string, @Query() query: ReportQueryDto) {
    return this.reports.overview(tenantId, query);
  }

  @Get('kpi')
  @RequirePermissions('reports:read', 'analytics:read')
  @ApiOperation({ summary: 'Operational KPIs for a UTC date range: order timings (accept, kitchen prep, serve, dine, total), kitchen on-time rate and stations, waiter performance, guest payment requests (received, proof-photo coverage, cashier performance), collections by method and guest feedback ratings/comments. Owners see every branch; managers see only their own branch.' })
  kpi(@CurrentTenant() tenantId: string, @Query() query: ReportQueryDto, @CurrentUser() user: AuthUser) {
    return this.kpiService.overview(tenantId, query, user);
  }

  @Get('ledger')
  @RequirePermissions('finance:read')
  @ApiOperation({ summary: 'Append-only financial ledger (sales, payments, refunds, expenses, adjustments)' })
  ledgerList(@CurrentTenant() tenantId: string, @Query() query: ListLedgerQueryDto) {
    return this.ledger.list(tenantId, query);
  }
}

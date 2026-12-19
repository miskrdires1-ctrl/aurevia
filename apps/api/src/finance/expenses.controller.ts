import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, AuthenticatedRequest, CurrentTenant, CurrentUser, RequirePermissions } from '../common/auth.types';
import { clientIp, userAgent } from '../common/request-meta';
import { CreateExpenseDto, ListExpensesQueryDto, VoidExpenseDto } from './dto/finance.dto';
import { ExpensesService } from './expenses.service';

@ApiTags('expenses')
@ApiBearerAuth()
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get()
  @RequirePermissions('finance:read')
  @ApiOperation({ summary: 'List expenses (paginated, filterable by branch, status, category, expense date)' })
  list(@CurrentTenant() tenantId: string, @Query() query: ListExpensesQueryDto) {
    return this.expenses.list(tenantId, query);
  }

  @Post()
  @RequirePermissions('finance:manage')
  @ApiOperation({ summary: 'Record an expense (status RECORDED — it affects the ledger and reports only once approved)' })
  create(@CurrentTenant() tenantId: string, @Body() dto: CreateExpenseDto, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.expenses.create(tenantId, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Get(':id')
  @RequirePermissions('finance:read')
  @ApiOperation({ summary: 'Expense detail' })
  get(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.expenses.get(tenantId, id);
  }

  @Post(':id/approve')
  @RequirePermissions('finance:manage')
  @ApiOperation({ summary: 'Approve a recorded expense and post the EXPENSE debit to the ledger (must be a different user than the recorder)' })
  approve(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest) {
    return this.expenses.approve(tenantId, id, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }

  @Post(':id/void')
  @RequirePermissions('finance:manage')
  @ApiOperation({ summary: 'Void an expense. Voiding an approved expense posts an ADJUSTMENT credit to the ledger.' })
  void(
    @CurrentTenant() tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidExpenseDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.expenses.void(tenantId, id, dto, user, { ipAddress: clientIp(req), userAgent: userAgent(req) });
  }
}

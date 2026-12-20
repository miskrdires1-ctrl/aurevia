import { Module } from '@nestjs/common';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';
import { FinanceController } from './finance.controller';
import { LedgerService } from './ledger.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { PaymentRequestsController } from './payment-requests.controller';
import { PaymentRequestsService } from './payment-requests.service';
import { KpiService } from './kpi.service';
import { PosController } from './pos.controller';
import { PosService } from './pos.service';
import { ProvidersService } from './providers.service';
import { ReceiptsController } from './receipts.controller';
import { ReceiptsService } from './receipts.service';
import { RefundsController } from './refunds.controller';
import { RefundsService } from './refunds.service';
import { ReportsService } from './reports.service';

@Module({
  controllers: [
    PosController,
    PaymentsController,
    PaymentRequestsController,
    ReceiptsController,
    RefundsController,
    ExpensesController,
    FinanceController,
  ],
  providers: [
    LedgerService,
    ReceiptsService,
    ProvidersService,
    PaymentsService,
    PaymentRequestsService,
    RefundsService,
    PosService,
    ExpensesService,
    ReportsService,
    KpiService,
  ],
  exports: [LedgerService, PaymentsService, PaymentRequestsService, ReportsService, PosService],
})
export class FinanceModule {}

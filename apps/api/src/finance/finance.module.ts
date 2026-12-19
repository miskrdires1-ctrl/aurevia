import { Module } from '@nestjs/common';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';
import { FinanceController } from './finance.controller';
import { LedgerService } from './ledger.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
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
    RefundsService,
    PosService,
    ExpensesService,
    ReportsService,
  ],
  exports: [LedgerService, PaymentsService, ReportsService, PosService],
})
export class FinanceModule {}

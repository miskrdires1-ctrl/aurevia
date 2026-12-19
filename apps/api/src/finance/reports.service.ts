import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PAYMENT_METHODS, PaymentMethod, ReportQueryDto } from './dto/finance.dto';
import { dayKey, resolveDateRange } from './finance.util';
import { getPaymentAdapter } from './payment-adapters/payment-adapters';

const PAID_PAYMENT_STATUSES = ['COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED'] as const;

interface DailyRow {
  date: string;
  ordersCompleted: number;
  grossSalesMinor: number;
  discountsMinor: number;
  serviceChargesMinor: number;
  taxesMinor: number;
  totalBilledMinor: number;
  refundsMinor: number;
  paymentsMinor: number;
  expensesMinor: number;
}

interface BranchRow {
  branchId: string;
  branchName: string;
  ordersCompleted: number;
  grossSalesMinor: number;
  discountsMinor: number;
  serviceChargesMinor: number;
  taxesMinor: number;
  totalBilledMinor: number;
  refundsMinor: number;
  paymentsMinor: number;
  expensesMinor: number;
}

const netSalesOf = (r: { grossSalesMinor: number; discountsMinor: number; serviceChargesMinor: number; refundsMinor: number }) =>
  r.grossSalesMinor - r.discountsMinor + r.serviceChargesMinor - r.refundsMinor;

export const REPORT_DEFINITIONS = {
  attribution: 'Dates are UTC calendar days (from 00:00:00.000Z to 23:59:59.999Z inclusive).',
  grossSalesMinor: 'Sum of item subtotals (menu prices incl. modifiers, before discounts, service charge and tax) of orders marked COMPLETED in the range.',
  discountsMinor: 'Sum of bill discounts granted on those completed orders.',
  serviceChargesMinor: 'Sum of service charges billed on those completed orders.',
  taxesMinor: 'Sum of tax billed on those completed orders (collected on behalf of the tax authority — not revenue).',
  totalBilledMinor: 'grossSales + serviceCharges + taxes − discounts = sum of order totals of completed orders.',
  refundsMinor: 'Sum of refunds PROCESSED in the range. A refund can belong to a sale completed in another period.',
  netSalesMinor: 'grossSales − discounts + serviceCharges − refunds. Tax excluded. This is revenue, not profit.',
  paymentsMinor: 'Sum of verified payments (completed, partially refunded or refunded) whose verification happened in the range.',
  netCollectedMinor: 'payments − refunds: net money retained from collection activity in the range.',
  outstandingMinor: 'Unpaid balance (total − paid) on non-cancelled bills created on or before the end of the range. Refunds do not create a new balance.',
  expensesMinor: 'Sum of APPROVED expenses with expenseDate inside the range (voided expenses are excluded).',
  unallocatedExpensesMinor: 'Approved expenses that are not assigned to a branch (included in tenant-wide totals only).',
  netProfitMinor: 'netSales − approved expenses. It excludes taxes collected and is before cost of goods sold (inventory costing is a later phase). It is not the same as gross sales or cash collected.',
  marginBps: 'netProfit / netSales in basis points (1% = 100 bps); null when there are no net sales.',
  overShortMinor: 'Sum of cash variances (counted − expected) for shifts CLOSED in the range. Positive = over, negative = short.',
} as const;

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(tenantId: string, query: ReportQueryDto) {
    const range = resolveDateRange(query.from, query.to, { maxDays: 366 });
    const branchId = query.branchId ?? null;
    if (branchId) {
      const branch = await this.prisma.branch.findFirst({ where: { id: branchId, tenantId, deletedAt: null }, select: { id: true } });
      if (!branch) throw new NotFoundException('Branch not found');
    }
    const branchWhere = branchId ? { branchId } : {};

    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true, name: true } });
    const branches = await this.prisma.branch.findMany({
      where: { tenantId, deletedAt: null, ...(branchId ? { id: branchId } : {}) },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });

    const endDayStart = new Date(`${range.toDay}T00:00:00.000Z`);
    const [orders, payments, refunds, expenses, openOrders, closedShifts] = await Promise.all([
      this.prisma.order.findMany({
        where: { tenantId, ...branchWhere, status: 'COMPLETED', completedAt: { gte: range.from, lte: range.to } },
        select: { id: true, branchId: true, subtotalMinor: true, discountMinor: true, serviceChargeMinor: true, taxMinor: true, totalMinor: true, completedAt: true },
      }),
      this.prisma.payment.findMany({
        where: { tenantId, ...branchWhere, status: { in: [...PAID_PAYMENT_STATUSES] }, verifiedAt: { gte: range.from, lte: range.to } },
        select: { id: true, branchId: true, methodKind: true, amountMinor: true, verifiedAt: true },
      }),
      this.prisma.refund.findMany({
        where: { tenantId, ...branchWhere, status: 'PROCESSED', processedAt: { gte: range.from, lte: range.to } },
        select: { id: true, branchId: true, amountMinor: true, processedAt: true, payment: { select: { methodKind: true } } },
      }),
      this.prisma.expense.findMany({
        where: { tenantId, ...branchWhere, status: 'APPROVED', expenseDate: { gte: range.from, lte: endDayStart } },
        select: { id: true, branchId: true, category: true, amountMinor: true, expenseDate: true },
      }),
      this.prisma.order.findMany({
        where: {
          tenantId,
          ...branchWhere,
          status: { not: 'CANCELLED' },
          createdAt: { lte: range.to },
          paidMinor: { lt: this.prisma.order.fields.totalMinor },
        },
        select: { id: true, totalMinor: true, paidMinor: true },
      }),
      this.prisma.cashShift.findMany({
        where: { tenantId, ...branchWhere, status: 'CLOSED', closedAt: { gte: range.from, lte: range.to } },
        select: { id: true, varianceMinor: true },
      }),
    ]);

    const daily = new Map<string, DailyRow>();
    const dayRow = (key: string): DailyRow => {
      let row = daily.get(key);
      if (!row) {
        row = {
          date: key,
          ordersCompleted: 0,
          grossSalesMinor: 0,
          discountsMinor: 0,
          serviceChargesMinor: 0,
          taxesMinor: 0,
          totalBilledMinor: 0,
          refundsMinor: 0,
          paymentsMinor: 0,
          expensesMinor: 0,
        };
        daily.set(key, row);
      }
      return row;
    };
    const branchAgg = new Map<string, BranchRow>(
      branches.map((b) => [
        b.id,
        {
          branchId: b.id,
          branchName: b.name,
          ordersCompleted: 0,
          grossSalesMinor: 0,
          discountsMinor: 0,
          serviceChargesMinor: 0,
          taxesMinor: 0,
          totalBilledMinor: 0,
          refundsMinor: 0,
          paymentsMinor: 0,
          expensesMinor: 0,
        },
      ]),
    );
    const branchRow = (id: string): BranchRow => {
      let row = branchAgg.get(id);
      if (!row) {
        row = {
          branchId: id,
          branchName: id,
          ordersCompleted: 0,
          grossSalesMinor: 0,
          discountsMinor: 0,
          serviceChargesMinor: 0,
          taxesMinor: 0,
          totalBilledMinor: 0,
          refundsMinor: 0,
          paymentsMinor: 0,
          expensesMinor: 0,
        };
        branchAgg.set(id, row);
      }
      return row;
    };
    const methodAgg = new Map<PaymentMethod, { paymentsMinor: number; paymentsCount: number; refundsMinor: number; refundsCount: number }>();
    for (const code of PAYMENT_METHODS) methodAgg.set(code, { paymentsMinor: 0, paymentsCount: 0, refundsMinor: 0, refundsCount: 0 });
    const categoryAgg = new Map<string, number>();

    for (const o of orders) {
      const d = dayRow(dayKey(o.completedAt as Date));
      const b = branchRow(o.branchId);
      d.ordersCompleted += 1;
      b.ordersCompleted += 1;
      d.grossSalesMinor += o.subtotalMinor;
      b.grossSalesMinor += o.subtotalMinor;
      d.discountsMinor += o.discountMinor;
      b.discountsMinor += o.discountMinor;
      d.serviceChargesMinor += o.serviceChargeMinor;
      b.serviceChargesMinor += o.serviceChargeMinor;
      d.taxesMinor += o.taxMinor;
      b.taxesMinor += o.taxMinor;
      d.totalBilledMinor += o.totalMinor;
      b.totalBilledMinor += o.totalMinor;
    }
    for (const p of payments) {
      const d = dayRow(dayKey(p.verifiedAt as Date));
      const b = branchRow(p.branchId);
      d.paymentsMinor += p.amountMinor;
      b.paymentsMinor += p.amountMinor;
      const m = methodAgg.get(p.methodKind as PaymentMethod)!;
      m.paymentsMinor += p.amountMinor;
      m.paymentsCount += 1;
    }
    for (const r of refunds) {
      const d = dayRow(dayKey(r.processedAt as Date));
      const b = branchRow(r.branchId);
      d.refundsMinor += r.amountMinor;
      b.refundsMinor += r.amountMinor;
      const m = methodAgg.get(r.payment.methodKind as PaymentMethod)!;
      m.refundsMinor += r.amountMinor;
      m.refundsCount += 1;
    }
    for (const e of expenses) {
      const d = dayRow(dayKey(e.expenseDate));
      d.expensesMinor += e.amountMinor;
      if (e.branchId) branchRow(e.branchId).expensesMinor += e.amountMinor;
      categoryAgg.set(e.category, (categoryAgg.get(e.category) ?? 0) + e.amountMinor);
    }

    const totalOf = (pick: (d: DailyRow) => number) => [...daily.values()].reduce((s, d) => s + pick(d), 0);
    const ordersCompleted = orders.length;
    const grossSalesMinor = totalOf((d) => d.grossSalesMinor);
    const discountsMinor = totalOf((d) => d.discountsMinor);
    const serviceChargesMinor = totalOf((d) => d.serviceChargesMinor);
    const taxesMinor = totalOf((d) => d.taxesMinor);
    const totalBilledMinor = totalOf((d) => d.totalBilledMinor);
    const refundsMinor = totalOf((d) => d.refundsMinor);
    const paymentsMinor = totalOf((d) => d.paymentsMinor);
    const expensesMinor = totalOf((d) => d.expensesMinor);
    const netSalesMinor = grossSalesMinor - discountsMinor + serviceChargesMinor - refundsMinor;
    const netCollectedMinor = paymentsMinor - refundsMinor;
    const netProfitMinor = netSalesMinor - expensesMinor;
    const marginBps = netSalesMinor > 0 ? Math.round((netProfitMinor * 10000) / netSalesMinor) : null;
    const outstandingMinor = openOrders.reduce((s, o) => s + Math.max(o.totalMinor - o.paidMinor, 0), 0);

    const byMethod = PAYMENT_METHODS.map((code) => {
      const m = methodAgg.get(code)!;
      return {
        methodKind: code,
        label: getPaymentAdapter(code).label,
        paymentsMinor: m.paymentsMinor,
        paymentsCount: m.paymentsCount,
        refundsMinor: m.refundsMinor,
        refundsCount: m.refundsCount,
        netMinor: m.paymentsMinor - m.refundsMinor,
      };
    }).filter((m) => m.paymentsCount > 0 || m.refundsCount > 0);

    const unallocatedExpensesMinor = expenses.filter((e) => !e.branchId).reduce((s, e) => s + e.amountMinor, 0);
    const byBranch = [...branchAgg.values()].map((b) => {
      const ns = netSalesOf(b);
      return { ...b, netSalesMinor: ns, netCollectedMinor: b.paymentsMinor - b.refundsMinor, netProfitMinor: ns - b.expensesMinor };
    });
    const overShortMinor = closedShifts.reduce((s, sh) => s + (sh.varianceMinor ?? 0), 0);

    return {
      range: {
        from: range.fromDay,
        to: range.toDay,
        days: range.days.length,
        branchId,
        branchName: branchId ? (branchAgg.get(branchId)?.branchName ?? null) : null,
      },
      tenantName: tenant.name,
      currency: tenant.currency,
      sales: {
        ordersCompleted,
        grossSalesMinor,
        discountsMinor,
        serviceChargesMinor,
        taxesMinor,
        totalBilledMinor,
        refundsMinor,
        netSalesMinor,
      },
      collections: {
        paymentsMinor,
        refundsPaidMinor: refundsMinor,
        netCollectedMinor,
        byMethod,
      },
      outstanding: {
        outstandingMinor,
        billsCount: openOrders.length,
      },
      expenses: {
        expensesMinor,
        unallocatedMinor: unallocatedExpensesMinor,
        byCategory: [...categoryAgg.entries()].map(([category, amountMinor]) => ({ category, amountMinor })).sort((a, b) => b.amountMinor - a.amountMinor),
      },
      profit: {
        netSalesMinor,
        expensesMinor,
        netProfitMinor,
        marginBps,
      },
      reconciliation: {
        closedShifts: closedShifts.length,
        overShortMinor,
        shortShifts: closedShifts.filter((s) => (s.varianceMinor ?? 0) < 0).length,
        overShifts: closedShifts.filter((s) => (s.varianceMinor ?? 0) > 0).length,
      },
      byBranch,
      daily: [...daily.values()]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((d) => ({
          ...d,
          netSalesMinor: netSalesOf(d),
          netCollectedMinor: d.paymentsMinor - d.refundsMinor,
          netProfitMinor: netSalesOf(d) - d.expensesMinor,
        })),
      definitions: REPORT_DEFINITIONS,
    };
  }
}

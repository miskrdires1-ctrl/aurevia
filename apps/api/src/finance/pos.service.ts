import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderItem, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { calculateTotalsDetailed } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import {
  ApplyDiscountDto,
  CloseShiftDto,
  CreateRegisterDto,
  ListBillsQueryDto,
  ListShiftsQueryDto,
  OpenShiftDto,
  PAYMENT_METHODS,
  PaymentMethod,
  SplitBillDto,
  UpdateRegisterDto,
} from './dto/finance.dto';
import { Meta, Tx, isUniqueViolation, lockKey, pad6 } from './finance.util';
import { getPaymentAdapter } from './payment-adapters/payment-adapters';

type Db = Prisma.TransactionClient | PrismaService;

const PAID_PAYMENT_STATUSES = ['COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED'] as const;

export interface ShiftMethodSummary {
  methodKind: PaymentMethod;
  label: string;
  openingFloatMinor: number;
  paymentsMinor: number;
  refundsMinor: number;
  expectedMinor: number;
  countedMinor: number | null;
  varianceMinor: number | null;
  paymentsCount: number;
  refundsCount: number;
}

function billLines(items: { unitPriceMinor: number; modifiersTotalMinor: number; quantity: number; taxRateBps: number }[]) {
  return items.map((i) => ({ unitPriceMinor: i.unitPriceMinor + i.modifiersTotalMinor, quantity: i.quantity, taxRateBps: i.taxRateBps }));
}

@Injectable()
export class PosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  // ── Registers ────────────────────────────────────────────────────────────

  async listRegisters(tenantId: string, branchId?: string) {
    const rows = await this.prisma.cashRegister.findMany({
      where: { tenantId, ...(branchId ? { branchId } : {}) },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      include: {
        branch: { select: { id: true, name: true } },
        cashShifts: {
          where: { status: 'OPEN' },
          orderBy: { openedAt: 'asc' },
          select: { id: true, cashierId: true, openedAt: true, openingFloatMinor: true, cashier: { select: { firstName: true, lastName: true } } },
        },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      branchId: r.branchId,
      branchName: r.branch.name,
      name: r.name,
      code: r.code,
      isActive: r.isActive,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      openShift: r.cashShifts[0]
        ? {
            id: r.cashShifts[0].id,
            cashierId: r.cashShifts[0].cashierId,
            cashierName: `${r.cashShifts[0].cashier.firstName} ${r.cashShifts[0].cashier.lastName}`.trim(),
            openedAt: r.cashShifts[0].openedAt,
            openingFloatMinor: r.cashShifts[0].openingFloatMinor,
          }
        : null,
    }));
  }

  async createRegister(tenantId: string, dto: CreateRegisterDto, user: AuthUser, meta: Meta) {
    const branch = await this.prisma.branch.findFirst({ where: { id: dto.branchId, tenantId, deletedAt: null }, select: { id: true, name: true } });
    if (!branch) throw new NotFoundException('Branch not found');
    const duplicate = await this.prisma.cashRegister.findFirst({ where: { tenantId, branchId: dto.branchId, code: dto.code } });
    if (duplicate) throw new ConflictException(`A register with code ${dto.code} already exists at ${branch.name}`);
    try {
      const register = await this.prisma.cashRegister.create({
        data: { tenantId, branchId: dto.branchId, name: dto.name.trim(), code: dto.code },
      });
      await this.audit.log({
        tenantId,
        actorUserId: user.userId,
        action: 'register.created',
        entityType: 'CashRegister',
        entityId: register.id,
        after: { name: register.name, code: register.code, branchId: register.branchId },
        ...meta,
      });
      return { ...register, branchName: branch.name, openShift: null };
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException(`A register with code ${dto.code} already exists at this branch`);
      throw err;
    }
  }

  async updateRegister(tenantId: string, id: string, dto: UpdateRegisterDto, user: AuthUser, meta: Meta) {
    const existing = await this.prisma.cashRegister.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Register not found');
    if (dto.isActive === false) {
      const open = await this.prisma.cashShift.count({ where: { tenantId, registerId: id, status: 'OPEN' } });
      if (open > 0) throw new ConflictException('Close the open shift on this register before deactivating it');
    }
    const updated = await this.prisma.cashRegister.update({
      where: { id },
      data: { ...(dto.name !== undefined ? { name: dto.name.trim() } : {}), ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}) },
    });
    await this.audit.log({
      tenantId,
      actorUserId: user.userId,
      action: 'register.updated',
      entityType: 'CashRegister',
      entityId: id,
      before: { name: existing.name, isActive: existing.isActive },
      after: { name: updated.name, isActive: updated.isActive },
      ...meta,
    });
    return updated;
  }

  // ── Shifts & reconciliation ──────────────────────────────────────────────

  async openShift(tenantId: string, dto: OpenShiftDto, user: AuthUser, meta: Meta) {
    const register = await this.prisma.cashRegister.findFirst({ where: { id: dto.registerId, tenantId } });
    if (!register) throw new NotFoundException('Cash register not found');
    if (register.branchId !== dto.branchId) throw new BadRequestException('The register does not belong to the selected branch');
    if (!register.isActive) throw new ConflictException('This register is inactive');

    try {
      const shiftId = await this.prisma.$transaction(async (tx) => {
        await lockKey(tx, `shift-register:${register.id}`);
        const registerOpen = await tx.cashShift.findFirst({ where: { tenantId, registerId: register.id, status: 'OPEN' }, select: { id: true } });
        if (registerOpen) throw new ConflictException(`${register.name} already has an open shift`);
        const mine = await tx.cashShift.findFirst({ where: { tenantId, cashierId: user.userId, status: 'OPEN' }, select: { id: true } });
        if (mine) throw new ConflictException('You already have an open shift — close it before opening another one');
        const shift = await tx.cashShift.create({
          data: {
            tenantId,
            branchId: register.branchId,
            registerId: register.id,
            cashierId: user.userId,
            status: 'OPEN',
            openingFloatMinor: dto.openingFloatMinor,
            notes: dto.notes?.trim() || null,
          },
        });
        await this.audit.log(
          {
            tenantId,
            actorUserId: user.userId,
            action: 'shift.opened',
            entityType: 'CashShift',
            entityId: shift.id,
            after: { registerId: register.id, registerName: register.name, openingFloatMinor: shift.openingFloatMinor, notes: shift.notes },
            ...meta,
          },
          tx,
        );
        return shift.id;
      });
      return this.getShift(tenantId, shiftId);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('This register or cashier already has an open shift');
      throw err;
    }
  }

  async currentShift(tenantId: string, user: AuthUser, branchId?: string) {
    const shift = await this.prisma.cashShift.findFirst({
      where: { tenantId, cashierId: user.userId, status: 'OPEN', ...(branchId ? { branchId } : {}) },
      select: { id: true },
    });
    if (!shift) return null;
    return this.getShift(tenantId, shift.id);
  }

  async listShifts(tenantId: string, query: ListShiftsQueryDto) {
    const where: Prisma.CashShiftWhereInput = { tenantId };
    if (query.branchId) where.branchId = query.branchId;
    if (query.status) where.status = query.status;
    if (query.registerId) where.registerId = query.registerId;
    const [total, shifts] = await this.prisma.$transaction([
      this.prisma.cashShift.count({ where }),
      this.prisma.cashShift.findMany({
        where,
        orderBy: { openedAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
        include: {
          register: { select: { id: true, name: true, code: true } },
          branch: { select: { id: true, name: true } },
          cashier: { select: { id: true, firstName: true, lastName: true } },
        },
      }),
    ]);

    const openIds = shifts.filter((s) => s.status === 'OPEN').map((s) => s.id);
    const liveCash = new Map<string, number>();
    if (openIds.length > 0) {
      const [payments, refunds] = await Promise.all([
        this.prisma.payment.groupBy({
          by: ['shiftId'],
          where: { tenantId, shiftId: { in: openIds }, methodKind: 'CASH', status: { in: [...PAID_PAYMENT_STATUSES] } },
          _sum: { amountMinor: true },
        }),
        this.prisma.refund.groupBy({
          by: ['shiftId'],
          where: { tenantId, shiftId: { in: openIds }, status: 'PROCESSED', payment: { methodKind: 'CASH' } },
          _sum: { amountMinor: true },
        }),
      ]);
      for (const p of payments) if (p.shiftId) liveCash.set(p.shiftId, (liveCash.get(p.shiftId) ?? 0) + (p._sum.amountMinor ?? 0));
      for (const r of refunds) if (r.shiftId) liveCash.set(r.shiftId, (liveCash.get(r.shiftId) ?? 0) - (r._sum.amountMinor ?? 0));
    }

    const rows = shifts.map((s) => ({
      id: s.id,
      status: s.status,
      branchId: s.branchId,
      branchName: s.branch.name,
      registerId: s.registerId,
      registerName: s.register.name,
      registerCode: s.register.code,
      cashierId: s.cashierId,
      cashierName: `${s.cashier.firstName} ${s.cashier.lastName}`.trim(),
      openingFloatMinor: s.openingFloatMinor,
      expectedCashMinor: s.status === 'CLOSED' ? s.expectedCashMinor : s.openingFloatMinor + (liveCash.get(s.id) ?? 0),
      countedCashMinor: s.countedCashMinor,
      varianceMinor: s.varianceMinor,
      notes: s.notes,
      openedAt: s.openedAt,
      closedAt: s.closedAt,
    }));
    return { total, page: query.page, pageSize: query.pageSize, rows };
  }

  async getShift(tenantId: string, id: string) {
    return this.shiftSummary(tenantId, id, this.prisma);
  }

  private async shiftSummary(tenantId: string, shiftId: string, client: Db) {
    const shift = await client.cashShift.findFirst({
      where: { id: shiftId, tenantId },
      include: {
        register: { select: { id: true, name: true, code: true } },
        branch: { select: { id: true, name: true } },
        cashier: { select: { id: true, firstName: true, lastName: true, email: true } },
        reconciliationRecords: true,
      },
    });
    if (!shift) throw new NotFoundException('Shift not found');

    const [payments, refunds] = await Promise.all([
      client.payment.findMany({
        where: { tenantId, shiftId, status: { in: [...PAID_PAYMENT_STATUSES] } },
        select: { methodKind: true, amountMinor: true },
      }),
      client.refund.findMany({
        where: { tenantId, shiftId, status: 'PROCESSED' },
        select: { amountMinor: true, payment: { select: { methodKind: true } } },
      }),
    ]);

    const agg = new Map<PaymentMethod, { paymentsMinor: number; refundsMinor: number; paymentsCount: number; refundsCount: number }>();
    for (const code of PAYMENT_METHODS) agg.set(code, { paymentsMinor: 0, refundsMinor: 0, paymentsCount: 0, refundsCount: 0 });
    for (const p of payments) {
      const a = agg.get(p.methodKind)!;
      a.paymentsMinor += p.amountMinor;
      a.paymentsCount += 1;
    }
    for (const r of refunds) {
      const a = agg.get(r.payment.methodKind)!;
      a.refundsMinor += r.amountMinor;
      a.refundsCount += 1;
    }
    const recordByMethod = new Map(shift.reconciliationRecords.map((r) => [r.methodKind as PaymentMethod, r]));
    const isClosed = shift.status === 'CLOSED';

    const methods: ShiftMethodSummary[] = PAYMENT_METHODS.map((code) => {
      const a = agg.get(code)!;
      const openingFloatMinor = code === 'CASH' ? shift.openingFloatMinor : 0;
      const rec = recordByMethod.get(code);
      // Closed shifts expose the reconciliation snapshot stored at closing time (immutable).
      const expectedMinor = isClosed && rec ? rec.expectedMinor : openingFloatMinor + a.paymentsMinor - a.refundsMinor;
      return {
        methodKind: code,
        label: getPaymentAdapter(code).label,
        openingFloatMinor,
        paymentsMinor: a.paymentsMinor,
        refundsMinor: a.refundsMinor,
        expectedMinor,
        countedMinor: rec ? rec.countedMinor : null,
        varianceMinor: rec ? rec.varianceMinor : null,
        paymentsCount: a.paymentsCount,
        refundsCount: a.refundsCount,
      };
    });
    const cash = methods.find((m) => m.methodKind === 'CASH')!;
    const nonCash = methods.filter((m) => m.methodKind !== 'CASH');

    return {
      id: shift.id,
      status: shift.status,
      branchId: shift.branchId,
      branchName: shift.branch.name,
      registerId: shift.registerId,
      registerName: shift.register.name,
      registerCode: shift.register.code,
      cashierId: shift.cashierId,
      cashierName: `${shift.cashier.firstName} ${shift.cashier.lastName}`.trim(),
      openingFloatMinor: shift.openingFloatMinor,
      expectedCashMinor: cash.expectedMinor,
      countedCashMinor: shift.countedCashMinor,
      varianceMinor: shift.varianceMinor,
      cashPaymentsMinor: cash.paymentsMinor,
      cashRefundsMinor: cash.refundsMinor,
      nonCashExpectedMinor: nonCash.reduce((s, m) => s + m.expectedMinor, 0),
      paymentsCount: payments.length,
      refundsCount: refunds.length,
      methods,
      reconciliationRecords: shift.reconciliationRecords.map((r) => ({
        id: r.id,
        methodKind: r.methodKind,
        expectedMinor: r.expectedMinor,
        countedMinor: r.countedMinor,
        varianceMinor: r.varianceMinor,
        notes: r.notes,
        reconciledAt: r.reconciledAt,
      })),
      notes: shift.notes,
      openedAt: shift.openedAt,
      closedAt: shift.closedAt,
    };
  }

  async closeShift(tenantId: string, id: string, dto: CloseShiftDto, user: AuthUser, meta: Meta) {
    const existing = await this.prisma.cashShift.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Shift not found');
    if (existing.status !== 'OPEN') throw new ConflictException('This shift is already closed');
    if (existing.cashierId !== user.userId && !user.permissions.includes('finance:manage')) {
      throw new ForbiddenException('Only the cashier who opened this shift or a finance manager can close it');
    }

    const counts = new Map<PaymentMethod, number>();
    for (const entry of dto.methodCounts ?? []) {
      if (entry.methodKind === 'CASH') throw new BadRequestException('countedCashMinor is used for cash — remove CASH from methodCounts');
      if (counts.has(entry.methodKind)) throw new BadRequestException(`Duplicate count for ${entry.methodKind}`);
      counts.set(entry.methodKind, entry.countedMinor);
    }

    await this.prisma.$transaction(async (tx) => {
      await lockKey(tx, `shift-close:${id}`);
      const shift = await tx.cashShift.findFirst({ where: { id, tenantId } });
      if (!shift) throw new NotFoundException('Shift not found');
      if (shift.status !== 'OPEN') throw new ConflictException('This shift is already closed');

      const summary = await this.shiftSummary(tenantId, id, tx);
      const now = new Date();
      const records: Prisma.ReconciliationRecordCreateManyInput[] = [];
      for (const m of summary.methods) {
        let counted: number | null;
        if (m.methodKind === 'CASH') counted = dto.countedCashMinor;
        else counted = counts.get(m.methodKind) ?? null;
        if (counted === null) {
          if (m.expectedMinor !== 0) {
            throw new BadRequestException(`countedMinor is required for ${m.label} (expected ${m.expectedMinor} minor units)`);
          }
          continue;
        }
        records.push({
          tenantId,
          branchId: shift.branchId,
          shiftId: shift.id,
          methodKind: m.methodKind,
          expectedMinor: m.expectedMinor,
          countedMinor: counted,
          varianceMinor: counted - m.expectedMinor,
          notes: null,
          reconciledById: user.userId,
          reconciledAt: now,
        });
      }
      const cashRecord = records.find((r) => r.methodKind === 'CASH')!;
      for (const r of records) {
        await tx.reconciliationRecord.create({ data: r });
      }
      await tx.cashShift.update({
        where: { id: shift.id },
        data: {
          status: 'CLOSED',
          closedAt: now,
          expectedCashMinor: cashRecord.expectedMinor,
          countedCashMinor: cashRecord.countedMinor,
          varianceMinor: cashRecord.varianceMinor,
          notes: dto.notes?.trim() ? dto.notes.trim() : shift.notes,
        },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: 'shift.closed',
          entityType: 'CashShift',
          entityId: shift.id,
          before: { status: 'OPEN' },
          after: {
            status: 'CLOSED',
            expectedCashMinor: cashRecord.expectedMinor,
            countedCashMinor: cashRecord.countedMinor,
            varianceMinor: cashRecord.varianceMinor,
            reconciliation: records.map((r) => ({ methodKind: r.methodKind, expectedMinor: r.expectedMinor, countedMinor: r.countedMinor, varianceMinor: r.varianceMinor })),
          },
          ...meta,
        },
        tx,
      );
    });

    return this.getShift(tenantId, id);
  }

  // ── Bills ────────────────────────────────────────────────────────────────

  async listBills(tenantId: string, query: ListBillsQueryDto) {
    const mode = query.status ?? 'open';
    const where: Prisma.OrderWhereInput = { tenantId, status: { not: 'CANCELLED' } };
    if (query.branchId) where.branchId = query.branchId;
    if (mode === 'open') {
      where.paidMinor = { lt: this.prisma.order.fields.totalMinor };
    } else if (mode === 'settled') {
      where.paidMinor = { gte: this.prisma.order.fields.totalMinor };
      where.totalMinor = { gt: 0 };
    }
    const search = query.search?.trim();
    if (search) {
      where.OR = [
        { orderNumber: { contains: search, mode: 'insensitive' } },
        { guestName: { contains: search, mode: 'insensitive' } },
        { table: { name: { contains: search, mode: 'insensitive' } } },
      ];
    }
    const [total, orders] = await this.prisma.$transaction([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: mode === 'open' ? [{ createdAt: 'asc' }] : [{ createdAt: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
        include: {
          branch: { select: { id: true, name: true } },
          table: { select: { id: true, name: true } },
          waiter: { select: { id: true, firstName: true, lastName: true } },
          _count: { select: { items: true, payments: true } },
        },
      }),
    ]);
    const rows = orders.map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      status: o.status,
      type: o.type,
      source: o.source,
      branchId: o.branchId,
      branchName: o.branch.name,
      tableId: o.tableId,
      tableName: o.table?.name ?? null,
      guestName: o.guestName,
      waiterName: o.waiter ? `${o.waiter.firstName} ${o.waiter.lastName}`.trim() : null,
      currency: o.currency,
      subtotalMinor: o.subtotalMinor,
      discountMinor: o.discountMinor,
      serviceChargeMinor: o.serviceChargeMinor,
      taxMinor: o.taxMinor,
      totalMinor: o.totalMinor,
      paidMinor: o.paidMinor,
      refundedMinor: o.refundedMinor,
      dueMinor: Math.max(o.totalMinor - o.paidMinor, 0),
      isSettled: o.paidMinor >= o.totalMinor,
      itemCount: o._count.items,
      paymentCount: o._count.payments,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
    }));
    return { total, page: query.page, pageSize: query.pageSize, rows };
  }

  async getBill(tenantId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId },
      include: {
        branch: { select: { id: true, name: true, address: true, phone: true } },
        table: { select: { id: true, name: true } },
        waiter: { select: { id: true, firstName: true, lastName: true } },
        items: { orderBy: { createdAt: 'asc' } },
        payments: {
          orderBy: { createdAt: 'asc' },
          include: {
            refunds: { orderBy: { createdAt: 'desc' } },
            receipts: { select: { id: true, receiptNumber: true, type: true, totalMinor: true, issuedAt: true } },
            createdBy: { select: { id: true, firstName: true, lastName: true } },
          },
        },
        receipts: { orderBy: { issuedAt: 'asc' }, select: { id: true, receiptNumber: true, type: true, totalMinor: true, issuedAt: true } },
      },
    });
    if (!order) throw new NotFoundException('Bill not found');
    const dueMinor = Math.max(order.totalMinor - order.paidMinor, 0);
    return {
      ...order,
      dueMinor,
      isSettled: order.paidMinor >= order.totalMinor,
      isFullyPaid: order.totalMinor > 0 && order.paidMinor >= order.totalMinor,
      canDiscount: order.status !== 'CANCELLED' && order.paidMinor === 0,
      canSplit: order.status !== 'CANCELLED' && order.paidMinor === 0 && order.discountMinor === 0,
    };
  }

  // ── Discounts ────────────────────────────────────────────────────────────

  async applyDiscount(tenantId: string, orderId: string, dto: ApplyDiscountDto, user: AuthUser, meta: Meta) {
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId, tenantId },
        include: { items: { orderBy: { createdAt: 'asc' } } },
      });
      if (!order) throw new NotFoundException('Bill not found');
      if (order.status === 'CANCELLED') throw new ConflictException('Cancelled orders cannot be discounted');
      if (order.items.length === 0) throw new BadRequestException('This bill has no items to discount');
      if (order.paidMinor > 0) throw new ConflictException('Discounts can only be applied before any payment has been recorded');
      const reason = dto.reason?.trim() || null;
      if (dto.amountMinor > 0 && !reason) throw new BadRequestException('A reason is required when applying a discount');

      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { taxRateBps: true, serviceChargeBps: true } });
      const lines = billLines(order.items);
      const subtotalMinor = lines.reduce((s, l) => s + l.unitPriceMinor * l.quantity, 0);
      if (dto.amountMinor > subtotalMinor) {
        throw new BadRequestException(`Discount cannot exceed the bill subtotal of ${subtotalMinor} minor units`);
      }
      const { totals, lineTaxes } = calculateTotalsDetailed(lines, {
        discountMinor: dto.amountMinor,
        serviceChargeBps: tenant.serviceChargeBps,
        fallbackTaxRateBps: tenant.taxRateBps,
      });

      await tx.order.update({
        where: { id: order.id },
        data: {
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          discountReason: totals.discountMinor > 0 ? reason : null,
          serviceChargeMinor: totals.serviceChargeMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
        },
      });
      for (let idx = 0; idx < order.items.length; idx += 1) {
        const item = order.items[idx];
        const tax = lineTaxes[idx] ?? 0;
        await tx.orderItem.update({ where: { id: item.id }, data: { taxMinor: tax, lineTotalMinor: item.lineSubtotalMinor + tax } });
      }
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: 'order.discount_applied',
          entityType: 'Order',
          entityId: order.id,
          before: { discountMinor: order.discountMinor, discountReason: order.discountReason, totalMinor: order.totalMinor, taxMinor: order.taxMinor },
          after: { discountMinor: totals.discountMinor, discountReason: totals.discountMinor > 0 ? reason : null, totalMinor: totals.totalMinor, taxMinor: totals.taxMinor },
          ...meta,
        },
        tx,
      );
    });
    return this.getBill(tenantId, orderId);
  }

  // ── Split bill ───────────────────────────────────────────────────────────

  async splitBill(tenantId: string, orderId: string, dto: SplitBillDto, user: AuthUser, meta: Meta) {
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId, tenantId },
        include: { items: { orderBy: { createdAt: 'asc' } } },
      });
      if (!order) throw new NotFoundException('Bill not found');
      if (order.status === 'CANCELLED') throw new ConflictException('Cancelled orders cannot be split');
      if (order.paidMinor > 0) throw new ConflictException('Payments have already been recorded — split the bill before taking payment');
      if (order.discountMinor > 0) throw new ConflictException('Remove the bill discount before splitting it');

      const wanted = new Map<string, number>();
      for (const line of dto.items) wanted.set(line.orderItemId, (wanted.get(line.orderItemId) ?? 0) + line.quantity);
      const itemsById = new Map(order.items.map((i) => [i.id, i]));
      for (const [itemId, qty] of wanted) {
        const item = itemsById.get(itemId);
        if (!item) throw new BadRequestException('One of the selected lines does not belong to this bill');
        if (qty > item.quantity) throw new BadRequestException(`Cannot move more than ${item.quantity} × "${item.nameSnapshot}"`);
      }
      const remainingQty = order.items.reduce((s, i) => s + i.quantity - (wanted.get(i.id) ?? 0), 0);
      if (remainingQty <= 0) throw new BadRequestException('Leave at least one item on the original bill — split off a smaller part of it');

      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { taxRateBps: true, serviceChargeBps: true, currency: true } });
      await lockKey(tx, `order-seq:${tenantId}`);
      const maxSeq = await tx.order.aggregate({ where: { tenantId }, _max: { sequenceNo: true } });
      const sequenceNo = (maxSeq._max.sequenceNo ?? 0) + 1;
      const orderNumber = `ORD-${pad6(sequenceNo)}`;

      const moved: { source: OrderItem; quantity: number }[] = [];
      for (const item of order.items) {
        const qty = wanted.get(item.id);
        if (qty) moved.push({ source: item, quantity: qty });
      }

      const newOrder = await tx.order.create({
        data: {
          tenantId,
          branchId: order.branchId,
          sequenceNo,
          orderNumber,
          type: order.type,
          source: order.source,
          status: order.status,
          tableId: order.tableId,
          roomId: order.roomId,
          waiterId: order.waiterId,
          createdById: user.userId,
          currency: order.currency,
          discountMinor: 0,
          confirmedAt: order.confirmedAt,
          notes: `Split from ${order.orderNumber}`,
          items: {
            create: moved.map(({ source: i, quantity }) => ({
              tenantId,
              menuItemId: i.menuItemId,
              nameSnapshot: i.nameSnapshot,
              skuSnapshot: i.skuSnapshot,
              variantNameSnapshot: i.variantNameSnapshot,
              unitPriceMinor: i.unitPriceMinor,
              quantity,
              modifiersSnapshot: i.modifiersSnapshot === null ? Prisma.JsonNull : (i.modifiersSnapshot as Prisma.InputJsonValue),
              modifiersTotalMinor: i.modifiersTotalMinor,
              lineSubtotalMinor: (i.unitPriceMinor + i.modifiersTotalMinor) * quantity,
              taxRateBps: i.taxRateBps,
              taxMinor: 0,
              lineTotalMinor: (i.unitPriceMinor + i.modifiersTotalMinor) * quantity,
              specialInstructions: i.specialInstructions,
              status: i.status,
              stationId: i.stationId,
              prepMinutes: i.prepMinutes,
            })),
          },
        },
        include: { items: { orderBy: { createdAt: 'asc' } } },
      });

      // Reduce or remove the moved quantities on the original bill.
      const remaining: { id: string; unitPriceMinor: number; modifiersTotalMinor: number; quantity: number; taxRateBps: number; lineSubtotalMinor: number }[] = [];
      for (const item of order.items) {
        const qty = wanted.get(item.id) ?? 0;
        if (qty === 0) {
          remaining.push(item);
        } else if (qty === item.quantity) {
          await tx.orderItem.delete({ where: { id: item.id } });
        } else {
          const newQty = item.quantity - qty;
          const newLineSubtotal = (item.unitPriceMinor + item.modifiersTotalMinor) * newQty;
          await tx.orderItem.update({ where: { id: item.id }, data: { quantity: newQty, lineSubtotalMinor: newLineSubtotal } });
          remaining.push({ ...item, quantity: newQty, lineSubtotalMinor: newLineSubtotal });
        }
      }

      const oldCalc = calculateTotalsDetailed(billLines(remaining), { serviceChargeBps: tenant.serviceChargeBps, fallbackTaxRateBps: tenant.taxRateBps });
      await tx.order.update({
        where: { id: order.id },
        data: {
          subtotalMinor: oldCalc.totals.subtotalMinor,
          serviceChargeMinor: oldCalc.totals.serviceChargeMinor,
          taxMinor: oldCalc.totals.taxMinor,
          totalMinor: oldCalc.totals.totalMinor,
        },
      });
      for (let idx = 0; idx < remaining.length; idx += 1) {
        const r = remaining[idx];
        const tax = oldCalc.lineTaxes[idx] ?? 0;
        await tx.orderItem.update({ where: { id: r.id }, data: { taxMinor: tax, lineTotalMinor: r.lineSubtotalMinor + tax } });
      }

      const newCalc = calculateTotalsDetailed(billLines(newOrder.items), { serviceChargeBps: tenant.serviceChargeBps, fallbackTaxRateBps: tenant.taxRateBps });
      await tx.order.update({
        where: { id: newOrder.id },
        data: {
          subtotalMinor: newCalc.totals.subtotalMinor,
          serviceChargeMinor: newCalc.totals.serviceChargeMinor,
          taxMinor: newCalc.totals.taxMinor,
          totalMinor: newCalc.totals.totalMinor,
        },
      });
      for (let idx = 0; idx < newOrder.items.length; idx += 1) {
        const n = newOrder.items[idx];
        const tax = newCalc.lineTaxes[idx] ?? 0;
        await tx.orderItem.update({ where: { id: n.id }, data: { taxMinor: tax, lineTotalMinor: n.lineSubtotalMinor + tax } });
      }

      await tx.orderStatusHistory.create({
        data: {
          tenantId,
          orderId: newOrder.id,
          fromStatus: null,
          toStatus: order.status,
          changedById: user.userId,
          changedByType: 'USER',
          note: `Split from ${order.orderNumber}`,
        },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: 'order.split',
          entityType: 'Order',
          entityId: order.id,
          before: { orderNumber: order.orderNumber, totalMinor: order.totalMinor, itemCount: order.items.length },
          after: {
            newOrderId: newOrder.id,
            newOrderNumber: newOrder.orderNumber,
            newTotalMinor: newCalc.totals.totalMinor,
            remainingTotalMinor: oldCalc.totals.totalMinor,
            movedItems: moved.map((m) => ({ name: m.source.nameSnapshot, quantity: m.quantity })),
          },
          ...meta,
        },
        tx,
      );
      return { newOrderId: newOrder.id };
    });

    const created = await this.prisma.order.findFirst({
      where: { id: result.newOrderId, tenantId },
      select: { id: true, orderNumber: true, status: true, type: true, source: true, branchId: true, tableId: true, totalMinor: true, currency: true, updatedAt: true, createdAt: true },
    });
    if (created) {
      this.realtime.emitToTenant(tenantId, 'order.created', {
        id: created.id,
        orderNumber: created.orderNumber,
        status: created.status,
        type: created.type,
        source: created.source,
        branchId: created.branchId,
        tableId: created.tableId,
        totalMinor: created.totalMinor,
        currency: created.currency,
        splitFrom: orderId,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      });
    }
    return {
      original: await this.getBill(tenantId, orderId),
      split: await this.getBill(tenantId, result.newOrderId),
    };
  }
}

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateRefundDto,
  ListRefundsQueryDto,
  ProcessRefundDto,
  RejectRefundDto,
} from './dto/finance.dto';
import { Meta, isUniqueViolation, lockKey } from './finance.util';
import { LedgerService } from './ledger.service';
import { PaymentsService } from './payments.service';
import { getPaymentAdapter } from './payment-adapters/payment-adapters';
import { ReceiptsService } from './receipts.service';

const REFUND_INCLUDE = {
  payment: {
    select: {
      id: true,
      reference: true,
      methodKind: true,
      status: true,
      amountMinor: true,
      refundedMinor: true,
      orderId: true,
      verifiedAt: true,
      providerReference: true,
    },
  },
  order: { select: { id: true, orderNumber: true, status: true, totalMinor: true, paidMinor: true, refundedMinor: true } },
  requestedBy: { select: { id: true, firstName: true, lastName: true } },
  approvedBy: { select: { id: true, firstName: true, lastName: true } },
  shift: { select: { id: true, status: true, openedAt: true, closedAt: true } },
} satisfies Prisma.RefundInclude;

const REFUNDABLE_PAYMENT_STATUSES = ['COMPLETED', 'PARTIALLY_REFUNDED'];

@Injectable()
export class RefundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
    private readonly receipts: ReceiptsService,
    private readonly payments: PaymentsService,
  ) {}

  async list(tenantId: string, query: ListRefundsQueryDto) {
    const where: Prisma.RefundWhereInput = { tenantId };
    if (query.status) where.status = query.status;
    if (query.paymentId) where.paymentId = query.paymentId;
    if (query.branchId) where.branchId = query.branchId;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.refund.count({ where }),
      this.prisma.refund.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
        include: REFUND_INCLUDE,
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, rows };
  }

  async get(tenantId: string, id: string) {
    const refund = await this.prisma.refund.findFirst({ where: { id, tenantId }, include: REFUND_INCLUDE });
    if (!refund) throw new NotFoundException('Refund not found');
    return refund;
  }

  async create(tenantId: string, dto: CreateRefundDto, user: AuthUser, meta: Meta) {
    try {
      const refundId = await this.prisma.$transaction(async (tx) => {
        await lockKey(tx, `refund-pay:${dto.paymentId}`);
        const payment = await tx.payment.findFirst({ where: { id: dto.paymentId, tenantId } });
        if (!payment) throw new NotFoundException('Payment not found');
        if (!REFUNDABLE_PAYMENT_STATUSES.includes(payment.status)) {
          throw new ConflictException('Only completed payments can be refunded');
        }
        const reserved = await tx.refund.aggregate({
          where: { tenantId, paymentId: payment.id, status: { in: ['PENDING', 'APPROVED'] } },
          _sum: { amountMinor: true },
        });
        const refundable = payment.amountMinor - payment.refundedMinor - (reserved._sum.amountMinor ?? 0);
        if (dto.amountMinor > refundable) {
          throw new BadRequestException(`Refund exceeds the refundable amount of ${refundable} minor units`);
        }
        const refund = await tx.refund.create({
          data: {
            tenantId,
            branchId: payment.branchId,
            paymentId: payment.id,
            orderId: payment.orderId,
            amountMinor: dto.amountMinor,
            currency: payment.currency,
            reason: dto.reason.trim(),
            status: 'PENDING',
            requestedById: user.userId,
          },
        });
        await this.audit.log(
          {
            tenantId,
            actorUserId: user.userId,
            action: 'refund.requested',
            entityType: 'Refund',
            entityId: refund.id,
            after: { paymentId: payment.id, paymentReference: payment.reference, amountMinor: dto.amountMinor, reason: refund.reason, status: 'PENDING' },
            ...meta,
          },
          tx,
        );
        return refund.id;
      });
      return this.get(tenantId, refundId);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('Concurrent refund request — please retry');
      throw err;
    }
  }

  async approve(tenantId: string, id: string, user: AuthUser, meta: Meta) {
    const existing = await this.prisma.refund.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Refund not found');
    if (existing.status !== 'PENDING') throw new ConflictException(`A ${existing.status.toLowerCase()} refund cannot be approved`);
    if (existing.requestedById === user.userId) {
      throw new ForbiddenException('A refund must be approved by a different user than the one who requested it');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await lockKey(tx, `refund-pay:${existing.paymentId}`);
      const refund = await tx.refund.findUniqueOrThrow({ where: { id: existing.id } });
      if (refund.status !== 'PENDING') throw new ConflictException(`A ${refund.status.toLowerCase()} refund cannot be approved`);
      const payment = await tx.payment.findUniqueOrThrow({ where: { id: refund.paymentId } });
      if (!REFUNDABLE_PAYMENT_STATUSES.includes(payment.status)) {
        throw new ConflictException('The payment is no longer in a refundable state');
      }
      const otherApproved = await tx.refund.aggregate({
        where: { tenantId, paymentId: payment.id, status: 'APPROVED', id: { not: refund.id } },
        _sum: { amountMinor: true },
      });
      const available = payment.amountMinor - payment.refundedMinor - (otherApproved._sum.amountMinor ?? 0);
      if (refund.amountMinor > available) {
        throw new ConflictException(`Other approved refunds already claim this payment — only ${available} minor units remain refundable`);
      }
      const res = await tx.refund.updateMany({
        where: { id: refund.id, tenantId, status: 'PENDING' },
        data: { status: 'APPROVED', approvedById: user.userId },
      });
      if (res.count === 0) throw new ConflictException('The refund changed state — refresh and try again');
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: 'refund.approved',
          entityType: 'Refund',
          entityId: refund.id,
          before: { status: 'PENDING' },
          after: { status: 'APPROVED', amountMinor: refund.amountMinor, paymentId: refund.paymentId },
          ...meta,
        },
        tx,
      );
      return refund.id;
    });
    return this.get(tenantId, updated);
  }

  async reject(tenantId: string, id: string, dto: RejectRefundDto, user: AuthUser, meta: Meta) {
    const existing = await this.prisma.refund.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Refund not found');
    if (existing.status !== 'PENDING') throw new ConflictException(`A ${existing.status.toLowerCase()} refund cannot be rejected`);

    await this.prisma.$transaction(async (tx) => {
      const res = await tx.refund.updateMany({
        where: { id, tenantId, status: 'PENDING' },
        data: { status: 'REJECTED', approvedById: user.userId },
      });
      if (res.count === 0) throw new ConflictException('The refund changed state — refresh and try again');
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: 'refund.rejected',
          entityType: 'Refund',
          entityId: id,
          before: { status: 'PENDING' },
          after: { status: 'REJECTED', reason: dto.reason?.trim() || null },
          ...meta,
        },
        tx,
      );
    });
    return this.get(tenantId, id);
  }

  async process(tenantId: string, id: string, dto: ProcessRefundDto, user: AuthUser, meta: Meta) {
    const existing = await this.prisma.refund.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Refund not found');
    if (existing.status !== 'APPROVED') {
      throw new ConflictException(`Only approved refunds can be processed (this refund is ${existing.status.toLowerCase()})`);
    }
    const payment = await this.prisma.payment.findFirst({ where: { id: existing.paymentId, tenantId } });
    if (!payment) throw new NotFoundException('Payment not found');
    const adapter = getPaymentAdapter(payment.methodKind);
    const isCash = payment.methodKind === 'CASH';
    const providerRefundId = dto.providerRefundId?.trim() || null;
    if (!isCash && !providerRefundId) {
      throw new BadRequestException('providerRefundId (the bank or provider reversal reference) is required to process a non-cash refund');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await lockKey(tx, `refund-pay:${payment.id}`);
      if (payment.orderId) await lockKey(tx, `pay-order:${payment.orderId}`);
      const refund = await tx.refund.findUniqueOrThrow({ where: { id: existing.id } });
      if (refund.status !== 'APPROVED') throw new ConflictException(`Only approved refunds can be processed (this refund is ${refund.status.toLowerCase()})`);
      const freshPayment = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
      if (!REFUNDABLE_PAYMENT_STATUSES.includes(freshPayment.status)) {
        throw new ConflictException('The payment is no longer in a refundable state');
      }
      const newRefunded = freshPayment.refundedMinor + refund.amountMinor;
      if (newRefunded > freshPayment.amountMinor) {
        throw new ConflictException('This refund would exceed the refunded payment amount');
      }

      let shiftId: string | null = null;
      if (isCash) {
        const openShift = await tx.cashShift.findFirst({ where: { tenantId, cashierId: user.userId, status: 'OPEN' } });
        if (!openShift) throw new ConflictException('Open a cashier shift before paying out cash refunds');
        if (openShift.branchId !== freshPayment.branchId) {
          throw new ConflictException('Your open shift belongs to another branch — cash refunds are paid out from the branch that took the payment');
        }
        shiftId = openShift.id;
      }

      const now = new Date();
      await tx.refund.update({
        where: { id: refund.id },
        data: { status: 'PROCESSED', processedAt: now, shiftId, providerRefundId: isCash ? null : providerRefundId },
      });

      const newStatus = newRefunded >= freshPayment.amountMinor ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
      await tx.payment.update({
        where: { id: freshPayment.id },
        data: { refundedMinor: { increment: refund.amountMinor }, status: newStatus },
      });

      if (refund.orderId) {
        await tx.order.update({ where: { id: refund.orderId }, data: { refundedMinor: { increment: refund.amountMinor } } });
      }

      await this.ledger.post(tx, {
        tenantId,
        branchId: freshPayment.branchId,
        shiftId,
        type: 'REFUND',
        direction: 'DEBIT',
        amountMinor: refund.amountMinor,
        currency: refund.currency,
        referenceType: 'refund',
        referenceId: refund.id,
        description: `Refund ${freshPayment.reference} · ${adapter.label}`,
        occurredAt: now,
        createdById: user.userId,
      });

      const [tenant, branch, order] = await Promise.all([
        tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } }),
        tx.branch.findUniqueOrThrow({ where: { id: freshPayment.branchId }, select: { name: true, address: true, phone: true } }),
        refund.orderId ? tx.order.findFirst({ where: { id: refund.orderId, tenantId }, select: { id: true, orderNumber: true } }) : Promise.resolve(null),
      ]);
      const snapshot = {
        type: 'REFUND',
        issuedAt: now.toISOString(),
        business: { name: tenant.name, branch: branch.name, address: branch.address, phone: branch.phone },
        order: order ? { id: order.id, orderNumber: order.orderNumber } : null,
        payment: {
          id: freshPayment.id,
          reference: freshPayment.reference,
          methodKind: freshPayment.methodKind,
          methodLabel: adapter.label,
          amountMinor: freshPayment.amountMinor,
          refundedMinor: newRefunded,
          status: newStatus,
          providerRefundId: isCash ? null : providerRefundId,
        },
        refund: {
          id: refund.id,
          amountMinor: refund.amountMinor,
          currency: refund.currency,
          reason: refund.reason,
          processedAt: now.toISOString(),
          processedBy: `${user.firstName} ${user.lastName}`.trim(),
        },
      };
      const receipt = await this.receipts.issue(tx, {
        tenantId,
        branchId: freshPayment.branchId,
        orderId: refund.orderId,
        paymentId: freshPayment.id,
        shiftId,
        type: 'REFUND',
        currency: refund.currency,
        subtotalMinor: 0,
        discountMinor: 0,
        serviceMinor: 0,
        taxMinor: 0,
        totalMinor: refund.amountMinor,
        snapshot,
        issuedById: user.userId,
      });

      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: 'refund.processed',
          entityType: 'Refund',
          entityId: refund.id,
          before: { status: 'APPROVED' },
          after: {
            status: 'PROCESSED',
            amountMinor: refund.amountMinor,
            paymentId: freshPayment.id,
            paymentStatus: newStatus,
            providerRefundId: isCash ? null : providerRefundId,
            shiftId,
            receiptNumber: receipt.receiptNumber,
          },
          ...meta,
        },
        tx,
      );
      return freshPayment.id;
    });

    await this.payments.emitPaymentEvent(tenantId, 'payment.refunded', result);
    return this.get(tenantId, id);
  }
}

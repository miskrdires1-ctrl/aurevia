import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Payment, PaymentStatus, Prisma } from '@prisma/client';
import { createHmac } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { safeEqual } from '../common/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ACTIVE_ORDER_STATUSES } from '../restaurant/orders/order-state';
import {
  CancelPaymentDto,
  CreatePaymentDto,
  ListPaymentsQueryDto,
  PAYMENT_METHODS,
  VerifyPaymentDto,
} from './dto/finance.dto';
import { Meta, Tx, dateFilter, isUniqueViolation, lockKey, pad6 } from './finance.util';
import { LedgerService } from './ledger.service';
import { ProvidersService } from './providers.service';
import { getPaymentAdapter, isExternalMethod } from './payment-adapters/payment-adapters';
import { ReceiptsService } from './receipts.service';

const PAYMENT_INCLUDE = {
  order: {
    select: {
      id: true,
      orderNumber: true,
      status: true,
      totalMinor: true,
      paidMinor: true,
      refundedMinor: true,
      branchId: true,
      tableId: true,
      table: { select: { id: true, name: true } },
    },
  },
  provider: { select: { id: true, code: true, name: true, kind: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  refunds: { orderBy: { createdAt: 'desc' } },
  receipts: { select: { id: true, receiptNumber: true, type: true, totalMinor: true, issuedAt: true } },
} satisfies Prisma.PaymentInclude;

type PaymentWithRelations = Prisma.PaymentGetPayload<{ include: typeof PAYMENT_INCLUDE }>;

export type PaymentRealtimeEvent = 'payment.completed' | 'payment.failed' | 'payment.refunded';

const PAID_STATUSES: PaymentStatus[] = ['COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED'];
const OPEN_STATUSES: PaymentStatus[] = ['PENDING', 'PROCESSING'];

function modifiersText(snapshot: unknown): string | null {
  if (!Array.isArray(snapshot)) return null;
  const names = snapshot
    .map((m) => (m && typeof m === 'object' && 'name' in m ? String((m as { name: unknown }).name) : null))
    .filter((n): n is string => Boolean(n));
  return names.length ? names.join(', ') : null;
}

interface FinalizeOptions {
  verifiedById: string | null;
  verifiedSource: 'cashier_confirmation' | 'provider_verify' | 'webhook';
  verifiedAt: Date;
  actorId: string | null;
  meta?: Meta;
  auditAction: string;
  providerTransactionId?: string | null;
  providerReference?: string | null;
  metadataPatch?: Record<string, unknown>;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
    private readonly receipts: ReceiptsService,
    private readonly providers: ProvidersService,
    private readonly realtime: RealtimeGateway,
  ) {}

  // ── Queries ──────────────────────────────────────────────────────────────

  async list(tenantId: string, query: ListPaymentsQueryDto) {
    const where: Prisma.PaymentWhereInput = { tenantId };
    if (query.branchId) where.branchId = query.branchId;
    if (query.orderId) where.orderId = query.orderId;
    if (query.shiftId) where.shiftId = query.shiftId;
    if (query.methodKind) where.methodKind = query.methodKind;
    if (query.status) where.status = { in: query.status.split(',') as PaymentStatus[] };
    const createdAt = dateFilter(query.from, query.to);
    if (createdAt) where.createdAt = createdAt;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.payment.count({ where }),
      this.prisma.payment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
        include: PAYMENT_INCLUDE,
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, rows };
  }

  async get(tenantId: string, id: string): Promise<PaymentWithRelations> {
    const payment = await this.prisma.payment.findFirst({ where: { id, tenantId }, include: PAYMENT_INCLUDE });
    if (!payment) throw new NotFoundException('Payment not found');
    return payment;
  }

  // ── Create ───────────────────────────────────────────────────────────────

  async create(tenantId: string, dto: CreatePaymentDto, user: AuthUser, meta: Meta, headerKey?: string) {
    const headerIdem = headerKey?.trim() || null;
    if (dto.idempotencyKey && headerIdem && dto.idempotencyKey !== headerIdem) {
      throw new BadRequestException('Idempotency-Key header does not match idempotencyKey in the body');
    }
    const idempotencyKey = dto.idempotencyKey ?? headerIdem;
    if (idempotencyKey) {
      if (idempotencyKey.length < 8 || idempotencyKey.length > 100) {
        throw new BadRequestException('Idempotency key must be 8-100 characters');
      }
      const existing = await this.prisma.payment.findFirst({ where: { tenantId, idempotencyKey } });
      if (existing) return this.get(tenantId, existing.id);
    }

    const adapter = getPaymentAdapter(dto.methodKind);
    const runtimes = await this.providers.runtimeMap(tenantId);
    const runtime = runtimes.get(adapter.code) ?? null;
    const availability = adapter.availability(runtime);
    if (!availability.available) throw new ConflictException(availability.reason ?? 'This payment method is not available');
    if (adapter.mode !== 'CASH' && dto.amountTenderedMinor !== undefined) {
      throw new BadRequestException('amountTenderedMinor only applies to cash payments');
    }

    const order = await this.prisma.order.findFirst({
      where: { id: dto.orderId, tenantId },
      select: { id: true, branchId: true, status: true, orderNumber: true, totalMinor: true, paidMinor: true, currency: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === 'CANCELLED') throw new ConflictException('Cancelled orders cannot be paid');

    const isCash = adapter.mode === 'CASH';
    const openShift = await this.prisma.cashShift.findFirst({ where: { tenantId, cashierId: user.userId, status: 'OPEN' } });
    let shiftId: string | null = null;
    if (isCash) {
      if (!openShift) throw new ConflictException('Open a cashier shift before recording cash payments');
      if (openShift.branchId !== order.branchId) {
        throw new ConflictException('Your open shift belongs to another branch — open a shift at this branch to take cash');
      }
      shiftId = openShift.id;
      if (dto.amountTenderedMinor === undefined) throw new BadRequestException('amountTenderedMinor is required for cash payments');
      if (dto.amountTenderedMinor < dto.amountMinor) throw new BadRequestException('Cash tendered cannot be less than the amount being paid');
    } else if (openShift && openShift.branchId === order.branchId) {
      shiftId = openShift.id;
    }

    const metadata: Record<string, unknown> = {};
    if (dto.reference?.trim()) metadata.customerReference = dto.reference.trim();
    if (dto.notes?.trim()) metadata.notes = dto.notes.trim();
    if (adapter.mode !== 'CASH') metadata.pendingHint = adapter.pendingHint;

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        await lockKey(tx, `pay-order:${order.id}`);
        if (idempotencyKey) {
          const dup = await tx.payment.findFirst({ where: { tenantId, idempotencyKey }, select: { id: true } });
          if (dup) return { paymentId: dup.id, emit: null as PaymentRealtimeEvent | null, orderCompleted: false };
        }
        const fresh = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { totalMinor: true, paidMinor: true, status: true } });
        if (fresh.status === 'CANCELLED') throw new ConflictException('Cancelled orders cannot be paid');
        const due = fresh.totalMinor - fresh.paidMinor;
        if (due <= 0) throw new ConflictException('This bill is already fully paid');
        if (dto.amountMinor > due) throw new BadRequestException(`Payment amount exceeds the outstanding balance of ${due} minor units`);

        await lockKey(tx, `pay-seq:${tenantId}`);
        const count = await tx.payment.count({ where: { tenantId } });
        const reference = `PAY-${pad6(count + 1)}`;
        const now = new Date();
        const payment = await tx.payment.create({
          data: {
            tenantId,
            branchId: order.branchId,
            orderId: order.id,
            shiftId,
            providerId: runtime?.providerId ?? null,
            methodKind: dto.methodKind,
            status: isCash ? 'COMPLETED' : 'PENDING',
            amountMinor: dto.amountMinor,
            currency: order.currency,
            amountTenderedMinor: isCash ? dto.amountTenderedMinor : null,
            changeMinor: isCash ? (dto.amountTenderedMinor as number) - dto.amountMinor : null,
            reference,
            idempotencyKey,
            verifiedAt: isCash ? now : null,
            verifiedById: isCash ? user.userId : null,
            verifiedSource: isCash ? 'cashier_confirmation' : null,
            metadata: Object.keys(metadata).length ? (metadata as Prisma.InputJsonValue) : undefined,
            createdById: user.userId,
          },
        });

        let orderCompleted = false;
        if (isCash) {
          const fin = await this.finalizeCompletion(tx, payment, {
            verifiedById: user.userId,
            verifiedSource: 'cashier_confirmation',
            verifiedAt: now,
            actorId: user.userId,
            meta,
            auditAction: 'payment.completed',
          });
          orderCompleted = fin.orderCompleted;
        } else {
          await this.audit.log(
            {
              tenantId,
              actorUserId: user.userId,
              action: 'payment.created',
              entityType: 'Payment',
              entityId: payment.id,
              after: { reference, methodKind: payment.methodKind, amountMinor: payment.amountMinor, status: payment.status, orderId: order.id, orderNumber: order.orderNumber },
              ...meta,
            },
            tx,
          );
        }
        return { paymentId: payment.id, emit: (isCash ? 'payment.completed' : null) as PaymentRealtimeEvent | null, orderCompleted };
      });

      if (result.emit) await this.emitPaymentEvent(tenantId, result.emit, result.paymentId);
      if (result.orderCompleted) await this.emitOrderCompletedEvent(tenantId, result.paymentId);
      return this.get(tenantId, result.paymentId);
    } catch (err) {
      if (isUniqueViolation(err)) {
        if (idempotencyKey) {
          const dup = await this.prisma.payment.findFirst({ where: { tenantId, idempotencyKey }, select: { id: true } });
          if (dup) return this.get(tenantId, dup.id);
        }
        throw new ConflictException('A concurrent payment was recorded for this bill — refresh the bill and try again');
      }
      throw err;
    }
  }

  // ── Manual verification (bank transfer) & cancellation ───────────────────

  async verify(tenantId: string, id: string, dto: VerifyPaymentDto, user: AuthUser, meta: Meta) {
    const payment = await this.prisma.payment.findFirst({ where: { id, tenantId } });
    if (!payment) throw new NotFoundException('Payment not found');
    if (isExternalMethod(payment.methodKind)) {
      const adapter = getPaymentAdapter(payment.methodKind);
      throw new ConflictException(`${adapter.label} payments are completed only by a verified provider webhook — they cannot be confirmed manually`);
    }
    if (payment.methodKind === 'CASH') {
      throw new ConflictException('Cash payments are confirmed at the till and cannot be verified manually');
    }
    if (getPaymentAdapter(payment.methodKind).mode !== 'MANUAL') {
      throw new ConflictException('This payment method cannot be confirmed manually');
    }
    if (!OPEN_STATUSES.includes(payment.status)) {
      throw new ConflictException(`A ${payment.status.toLowerCase()} payment cannot be verified`);
    }

    const orderCompleted = await this.prisma.$transaction(async (tx) => {
      if (payment.orderId) await lockKey(tx, `pay-order:${payment.orderId}`);
      const fresh = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
      if (!OPEN_STATUSES.includes(fresh.status)) throw new ConflictException(`A ${fresh.status.toLowerCase()} payment cannot be verified`);
      const fin = await this.finalizeCompletion(tx, fresh, {
        verifiedById: user.userId,
        verifiedSource: 'provider_verify',
        verifiedAt: new Date(),
        actorId: user.userId,
        meta,
        auditAction: 'payment.verified',
        providerReference: dto.providerReference.trim(),
        metadataPatch: dto.note?.trim() ? { verificationNote: dto.note.trim() } : undefined,
      });
      return fin.orderCompleted;
    });

    await this.emitPaymentEvent(tenantId, 'payment.completed', id);
    if (orderCompleted) await this.emitOrderCompletedEvent(tenantId, id);
    return this.get(tenantId, id);
  }

  async cancel(tenantId: string, id: string, dto: CancelPaymentDto, user: AuthUser, meta: Meta) {
    const payment = await this.prisma.payment.findFirst({ where: { id, tenantId } });
    if (!payment) throw new NotFoundException('Payment not found');
    if (!OPEN_STATUSES.includes(payment.status)) {
      throw new ConflictException(`A ${payment.status.toLowerCase()} payment cannot be cancelled`);
    }
    const res = await this.prisma.payment.updateMany({
      where: { id, tenantId, status: { in: OPEN_STATUSES } },
      data: { status: 'CANCELLED', failureReason: dto.reason?.trim() || 'Cancelled before confirmation' },
    });
    if (res.count === 0) throw new ConflictException('The payment changed state — refresh and try again');
    await this.audit.log({
      tenantId,
      actorUserId: user.userId,
      action: 'payment.cancelled',
      entityType: 'Payment',
      entityId: id,
      before: { status: payment.status },
      after: { status: 'CANCELLED', reason: dto.reason?.trim() || null },
      ...meta,
    });
    return this.get(tenantId, id);
  }

  // ── Completion (shared by cashier confirmation, manual verification, webhook) ──

  /**
   * Marks a payment COMPLETED and performs every side effect atomically:
   * allocation, order paid balance, ledger PAYMENT entry, immutable receipt, audit.
   * Callers MUST hold `pay-order:<orderId>` advisory lock inside `tx`.
   */
  private async finalizeCompletion(tx: Tx, payment: Payment, opts: FinalizeOptions) {
    if (!payment.orderId) throw new BadRequestException('Payment is not linked to an order');
    const order = await tx.order.findFirst({
      where: { id: payment.orderId, tenantId: payment.tenantId },
      include: { items: { orderBy: { createdAt: 'asc' } }, table: { select: { name: true } } },
    });
    if (!order) throw new NotFoundException('Order not found');

    const existingMeta: Record<string, unknown> = payment.metadata && typeof payment.metadata === 'object' ? (payment.metadata as Record<string, unknown>) : {};
    const mergedMeta = { ...existingMeta, ...(opts.metadataPatch ?? {}) };

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 'COMPLETED',
        verifiedAt: opts.verifiedAt,
        verifiedById: opts.verifiedById,
        verifiedSource: opts.verifiedSource,
        providerTransactionId: opts.providerTransactionId ?? payment.providerTransactionId,
        providerReference: opts.providerReference ?? payment.providerReference,
        failureReason: null,
        metadata: Object.keys(mergedMeta).length ? (mergedMeta as Prisma.InputJsonValue) : undefined,
      },
    });

    await tx.paymentAllocation.create({
      data: { tenantId: payment.tenantId, paymentId: payment.id, orderId: order.id, amountMinor: payment.amountMinor },
    });

    const updatedOrder = await tx.order.update({
      where: { id: order.id },
      data: { paidMinor: { increment: payment.amountMinor } },
      select: { paidMinor: true, totalMinor: true, refundedMinor: true },
    });
    if (updatedOrder.paidMinor > updatedOrder.totalMinor) {
      throw new ConflictException('This payment would exceed the outstanding balance of the bill');
    }

    // Settling the bill in full completes the order: revenue is recognised once, here or in
    // the restaurant flow, whichever completes the order first (COMPLETED is terminal).
    let orderCompleted = false;
    if (updatedOrder.paidMinor >= updatedOrder.totalMinor && updatedOrder.totalMinor > 0 && order.status !== 'COMPLETED' && order.status !== 'CANCELLED') {
      orderCompleted = true;
      const now = opts.verifiedAt;
      await tx.order.update({ where: { id: order.id }, data: { status: 'COMPLETED', completedAt: now } });
      await tx.kitchenTicket.updateMany({
        where: { tenantId: payment.tenantId, orderId: order.id, status: { in: ['QUEUED', 'PREPARING', 'READY'] } },
        data: { status: 'COMPLETED', completedAt: now },
      });
      await tx.orderItem.updateMany({
        where: { tenantId: payment.tenantId, orderId: order.id, status: { in: ['PENDING', 'PREPARING', 'READY'] } },
        data: { status: 'SERVED' },
      });
      await tx.waiterAssignment.updateMany({ where: { tenantId: payment.tenantId, orderId: order.id, isActive: true }, data: { isActive: false, endedAt: now } });
      if (order.tableId) {
        const otherActive = await tx.order.count({ where: { tenantId: payment.tenantId, tableId: order.tableId, id: { not: order.id }, status: { in: ACTIVE_ORDER_STATUSES } } });
        if (otherActive === 0) {
          await tx.diningTable.updateMany({ where: { id: order.tableId, tenantId: payment.tenantId, status: 'OCCUPIED' }, data: { status: 'AVAILABLE' } });
          await tx.waiterAssignment.updateMany({ where: { tenantId: payment.tenantId, tableId: order.tableId, isActive: true }, data: { isActive: false, endedAt: now } });
        }
      }
      await tx.orderStatusHistory.create({
        data: {
          tenantId: payment.tenantId,
          orderId: order.id,
          fromStatus: order.status,
          toStatus: 'COMPLETED',
          changedById: opts.actorId,
          changedByType: opts.actorId ? 'USER' : 'SYSTEM',
          note: `Bill paid in full (${payment.reference})`,
        },
      });
      await tx.financialTransaction.create({
        data: {
          tenantId: payment.tenantId,
          branchId: order.branchId,
          type: 'SALE',
          direction: 'CREDIT',
          amountMinor: order.totalMinor,
          currency: order.currency,
          referenceType: 'order',
          referenceId: order.id,
          description: `Sale ${order.orderNumber}`,
          occurredAt: now,
          createdById: opts.actorId,
        },
      });
    }
    const finalOrderStatus = orderCompleted ? 'COMPLETED' : order.status;

    const adapter = getPaymentAdapter(payment.methodKind);
    await this.ledger.post(tx, {
      tenantId: payment.tenantId,
      branchId: payment.branchId,
      shiftId: payment.shiftId,
      type: 'PAYMENT',
      direction: 'CREDIT',
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      referenceType: 'payment',
      referenceId: payment.id,
      description: `Payment ${payment.reference} · ${adapter.label}`,
      occurredAt: opts.verifiedAt,
      createdById: opts.actorId,
    });

    const [tenant, branch] = await Promise.all([
      tx.tenant.findUniqueOrThrow({ where: { id: payment.tenantId }, select: { name: true } }),
      tx.branch.findUniqueOrThrow({ where: { id: payment.branchId }, select: { name: true, address: true, phone: true } }),
    ]);
    const dueMinor = updatedOrder.totalMinor - updatedOrder.paidMinor;
    const snapshot = {
      type: 'PAYMENT',
      issuedAt: opts.verifiedAt.toISOString(),
      business: { name: tenant.name, branch: branch.name, address: branch.address, phone: branch.phone },
      order: {
        id: order.id,
        orderNumber: order.orderNumber,
        type: order.type,
        table: order.table?.name ?? null,
        guestName: order.guestName,
        status: finalOrderStatus,
        currency: order.currency,
      },
      items: order.items.map((i) => ({
        name: i.nameSnapshot,
        variant: i.variantNameSnapshot,
        modifiersText: modifiersText(i.modifiersSnapshot),
        quantity: i.quantity,
        unitPriceMinor: i.unitPriceMinor,
        lineTotalMinor: i.lineTotalMinor,
      })),
      totals: {
        subtotalMinor: order.subtotalMinor,
        discountMinor: order.discountMinor,
        serviceChargeMinor: order.serviceChargeMinor,
        taxMinor: order.taxMinor,
        totalMinor: order.totalMinor,
        paidMinor: updatedOrder.paidMinor,
        dueMinor,
      },
      payment: {
        id: payment.id,
        reference: payment.reference,
        methodKind: payment.methodKind,
        methodLabel: adapter.label,
        amountMinor: payment.amountMinor,
        amountTenderedMinor: payment.amountTenderedMinor,
        changeMinor: payment.changeMinor,
        providerReference: opts.providerReference ?? payment.providerReference ?? null,
        providerTransactionId: opts.providerTransactionId ?? payment.providerTransactionId ?? null,
        verifiedSource: opts.verifiedSource,
        verifiedAt: opts.verifiedAt.toISOString(),
      },
    };

    const receipt = await this.receipts.issue(tx, {
      tenantId: payment.tenantId,
      branchId: payment.branchId,
      orderId: order.id,
      paymentId: payment.id,
      shiftId: payment.shiftId,
      type: 'PAYMENT',
      currency: order.currency,
      subtotalMinor: order.subtotalMinor,
      discountMinor: order.discountMinor,
      serviceMinor: order.serviceChargeMinor,
      taxMinor: order.taxMinor,
      totalMinor: order.totalMinor,
      snapshot,
      issuedById: opts.actorId,
    });

    await this.audit.log(
      {
        tenantId: payment.tenantId,
        actorUserId: opts.actorId,
        actorType: opts.actorId ? 'USER' : 'SYSTEM',
        action: opts.auditAction,
        entityType: 'Payment',
        entityId: payment.id,
        before: { status: payment.status },
        after: {
          status: 'COMPLETED',
          methodKind: payment.methodKind,
          amountMinor: payment.amountMinor,
          verifiedSource: opts.verifiedSource,
          providerReference: opts.providerReference ?? payment.providerReference ?? null,
          orderId: order.id,
          orderNumber: order.orderNumber,
          orderStatus: finalOrderStatus,
          receiptNumber: receipt.receiptNumber,
        },
        ...(opts.meta ?? {}),
      },
      tx,
    );

    return { receiptNumber: receipt.receiptNumber, paidMinor: updatedOrder.paidMinor, dueMinor, orderCompleted };
  }

  // ── Provider webhooks ────────────────────────────────────────────────────

  /**
   * Process a signed provider webhook. The caller passes the untouched raw request body;
   * the signature (hex HMAC-SHA256 of the raw body with the provider's webhook secret,
   * header `x-aurevia-signature`) is verified before anything is read from the payload.
   */
  async handleWebhook(providerParam: string, key: string, rawBody: Buffer | undefined, body: unknown, signatureHeader: string | undefined) {
    const providerCode = providerParam.toUpperCase();
    if (!(PAYMENT_METHODS as readonly string[]).includes(providerCode)) throw new NotFoundException('Webhook endpoint not found');

    const provider = await this.prisma.runAsSystem(() => this.prisma.paymentProvider.findFirst({ where: { webhookKey: key } }));
    if (!provider || provider.code.toUpperCase() !== providerCode || !provider.tenantId) throw new NotFoundException('Webhook endpoint not found');

    const payload: Record<string, unknown> = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const eventIdRaw = typeof payload.eventId === 'string' ? payload.eventId.trim().slice(0, 120) : '';
    const eventType = typeof payload.eventType === 'string' && payload.eventType.trim() ? payload.eventType.trim().slice(0, 80) : 'unknown';

    const secret = this.providers.decryptWebhookSecret(provider);
    const raw = rawBody && rawBody.length > 0 ? rawBody : Buffer.from(JSON.stringify(body ?? {}), 'utf8');
    const headerValue = signatureHeader?.trim().toLowerCase() ?? '';
    const provided = headerValue.startsWith('sha256=') ? headerValue.slice(7) : headerValue;
    let signatureValid = false;
    if (secret && provided) {
      const expected = createHmac('sha256', secret).update(raw).digest('hex');
      signatureValid = safeEqual(expected, provided);
    }

    const baseEvent = {
      tenantId: provider.tenantId,
      providerId: provider.id,
      providerCode,
      eventId: eventIdRaw || null,
      eventType,
      payload: payload as Prisma.InputJsonValue,
    };

    if (!signatureValid) {
      await this.recordWebhookEvent({ ...baseEvent, signatureValid: false, status: 'FAILED', error: provided ? 'Invalid signature' : 'Missing signature' });
      throw new UnauthorizedException('Invalid webhook signature');
    }
    if (!eventIdRaw) {
      await this.recordWebhookEvent({ ...baseEvent, signatureValid: true, status: 'FAILED', error: 'Missing eventId' });
      throw new BadRequestException('eventId is required');
    }

    const eventRow = await this.recordWebhookEvent({ ...baseEvent, signatureValid: true, status: 'RECEIVED' });
    if (!eventRow) return { received: true, duplicate: true };

    try {
      const data: Record<string, unknown> =
        payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data) ? (payload.data as Record<string, unknown>) : payload;
      const reference =
        typeof data.reference === 'string'
          ? data.reference.trim()
          : typeof data.paymentReference === 'string'
            ? data.paymentReference.trim()
            : '';
      const outcome = await this.processWebhookEvent(provider.tenantId, provider.id, providerCode, eventRow.id, eventType, reference, data);
      return outcome;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Webhook processing failed';
      await this.prisma.runAsSystem(() =>
        this.prisma.webhookEvent.update({ where: { id: eventRow.id }, data: { status: 'FAILED', error: message.slice(0, 500), processedAt: new Date() } }),
      );
      throw err;
    }
  }

  private async recordWebhookEvent(input: {
    tenantId: string | null;
    providerId: string | null;
    providerCode: string;
    eventId: string | null;
    eventType: string;
    payload: Prisma.InputJsonValue;
    signatureValid: boolean;
    status: 'RECEIVED' | 'PROCESSED' | 'FAILED' | 'IGNORED';
    error?: string;
  }) {
    try {
      return await this.prisma.runAsSystem(() =>
        this.prisma.webhookEvent.create({
          data: {
            tenantId: input.tenantId,
            providerId: input.providerId,
            providerCode: input.providerCode,
            eventId: input.eventId,
            eventType: input.eventType,
            payload: input.payload,
            signatureValid: input.signatureValid,
            status: input.status,
            error: input.error ?? null,
            processedAt: input.status === 'RECEIVED' ? null : new Date(),
          },
        }),
      );
    } catch (err) {
      // (providerCode, eventId) is unique: the same delivery is never processed twice.
      if (isUniqueViolation(err)) return null;
      throw err;
    }
  }

  private async processWebhookEvent(
    tenantId: string,
    providerId: string,
    providerCode: string,
    eventRowId: string,
    eventType: string,
    reference: string,
    data: Record<string, unknown>,
  ) {
    return this.prisma.runWithTenant(tenantId, async () => {
      if (!reference) throw new BadRequestException('reference is required');
      const payment = await this.prisma.payment.findFirst({ where: { tenantId, reference } });
      if (!payment) {
        await this.finishEvent(eventRowId, 'IGNORED', 'No payment matches this reference');
        return { received: true, ignored: true };
      }
      if (payment.providerId !== providerId) throw new BadRequestException('Payment does not belong to this provider');

      if (eventType === 'payment.completed') {
        if (data.amountMinor !== undefined) {
          const amountMinor = typeof data.amountMinor === 'number' ? data.amountMinor : Number(data.amountMinor);
          if (!Number.isInteger(amountMinor) || amountMinor !== payment.amountMinor) {
            throw new BadRequestException('Webhook amount does not match the pending payment');
          }
        }
        if (typeof data.currency === 'string' && data.currency.toUpperCase() !== payment.currency.toUpperCase()) {
          throw new BadRequestException('Webhook currency does not match the pending payment');
        }
        const providerTransactionId = typeof data.providerTransactionId === 'string' ? data.providerTransactionId.trim().slice(0, 120) || null : null;

        const outcome = await this.prisma.$transaction(async (tx) => {
          if (payment.orderId) await lockKey(tx, `pay-order:${payment.orderId}`);
          const fresh = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
          if (PAID_STATUSES.includes(fresh.status)) {
            await tx.webhookEvent.update({
              where: { id: eventRowId },
              data: { status: 'PROCESSED', paymentId: fresh.id, processedAt: new Date(), error: 'Duplicate delivery — payment already completed' },
            });
            return { emit: null as PaymentRealtimeEvent | null, orderCompleted: false };
          }
          if (!OPEN_STATUSES.includes(fresh.status)) {
            throw new ConflictException(`Payment is ${fresh.status.toLowerCase()} and cannot be completed`);
          }
          const fin = await this.finalizeCompletion(tx, fresh, {
            verifiedById: null,
            verifiedSource: 'webhook',
            verifiedAt: new Date(),
            actorId: null,
            auditAction: 'payment.webhook_completed',
            providerTransactionId,
            metadataPatch: { webhookEventId: eventRowId, providerCode },
          });
          await tx.webhookEvent.update({
            where: { id: eventRowId },
            data: { status: 'PROCESSED', paymentId: fresh.id, processedAt: new Date() },
          });
          return { emit: 'payment.completed' as PaymentRealtimeEvent | null, orderCompleted: fin.orderCompleted };
        });

        if (outcome.emit) await this.emitPaymentEvent(tenantId, outcome.emit, payment.id);
        if (outcome.orderCompleted) await this.emitOrderCompletedEvent(tenantId, payment.id);
        return { received: true, status: 'PROCESSED' };
      }

      if (eventType === 'payment.failed') {
        const reason = typeof data.reason === 'string' && data.reason.trim() ? data.reason.trim().slice(0, 240) : 'Provider reported failure';
        const outcome = await this.prisma.$transaction(async (tx) => {
          if (payment.orderId) await lockKey(tx, `pay-order:${payment.orderId}`);
          const fresh = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
          if (PAID_STATUSES.includes(fresh.status)) {
            await tx.webhookEvent.update({
              where: { id: eventRowId },
              data: { status: 'IGNORED', paymentId: fresh.id, processedAt: new Date(), error: 'Payment was already completed — failure ignored' },
            });
            return { emit: null as PaymentRealtimeEvent | null };
          }
          if (!OPEN_STATUSES.includes(fresh.status)) {
            await tx.webhookEvent.update({
              where: { id: eventRowId },
              data: { status: 'IGNORED', paymentId: fresh.id, processedAt: new Date(), error: `Payment already ${fresh.status.toLowerCase()}` },
            });
            return { emit: null as PaymentRealtimeEvent | null };
          }
          const existingMeta: Record<string, unknown> = fresh.metadata && typeof fresh.metadata === 'object' ? (fresh.metadata as Record<string, unknown>) : {};
          await tx.payment.update({
            where: { id: fresh.id },
            data: {
              status: 'FAILED',
              failureReason: reason,
              metadata: { ...existingMeta, webhookEventId: eventRowId, providerCode } as Prisma.InputJsonValue,
            },
          });
          await tx.auditLog.create({
            data: {
              tenantId,
              actorUserId: null,
              actorType: 'SYSTEM',
              action: 'payment.failed',
              entityType: 'Payment',
              entityId: fresh.id,
              before: { status: fresh.status },
              after: { status: 'FAILED', reason },
            },
          });
          await tx.webhookEvent.update({
            where: { id: eventRowId },
            data: { status: 'PROCESSED', paymentId: fresh.id, processedAt: new Date() },
          });
          return { emit: 'payment.failed' as PaymentRealtimeEvent | null };
        });
        if (outcome.emit) await this.emitPaymentEvent(tenantId, outcome.emit, payment.id);
        return { received: true, status: 'PROCESSED' };
      }

      await this.finishEvent(eventRowId, 'IGNORED', `Unhandled event type "${eventType}"`);
      return { received: true, ignored: true };
    });
  }

  private async finishEvent(eventRowId: string, status: 'PROCESSED' | 'FAILED' | 'IGNORED', error: string) {
    await this.prisma.runAsSystem(() =>
      this.prisma.webhookEvent.update({ where: { id: eventRowId }, data: { status, error: error.slice(0, 500), processedAt: new Date() } }),
    );
  }

  // ── Realtime ─────────────────────────────────────────────────────────────

  async emitPaymentEvent(tenantId: string, event: PaymentRealtimeEvent, paymentId: string) {
    const p = await this.prisma.payment.findFirst({
      where: { id: paymentId, tenantId },
      select: {
        id: true,
        reference: true,
        orderId: true,
        branchId: true,
        methodKind: true,
        amountMinor: true,
        currency: true,
        status: true,
        refundedMinor: true,
        verifiedAt: true,
        updatedAt: true,
      },
    });
    if (!p) return;
    this.realtime.emitToTenant(tenantId, event, {
      id: p.id,
      reference: p.reference,
      orderId: p.orderId,
      branchId: p.branchId,
      methodKind: p.methodKind,
      amountMinor: p.amountMinor,
      currency: p.currency,
      status: p.status,
      refundedMinor: p.refundedMinor,
      verifiedAt: p.verifiedAt?.toISOString() ?? null,
      updatedAt: p.updatedAt.toISOString(),
    });
  }

  /** Mirrors orders.service emitOrderEvent for the `order.completed` event fired when a settled bill completes its order. */
  private async emitOrderCompletedEvent(tenantId: string, paymentId: string) {
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, tenantId }, select: { orderId: true } });
    if (!p?.orderId) return;
    const order = await this.prisma.order.findFirst({
      where: { id: p.orderId, tenantId },
      select: { id: true, orderNumber: true, status: true, type: true, source: true, branchId: true, tableId: true, totalMinor: true, currency: true, updatedAt: true },
    });
    if (!order) return;
    this.realtime.emitToTenant(tenantId, 'order.completed', {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      type: order.type,
      source: order.source,
      branchId: order.branchId,
      tableId: order.tableId,
      totalMinor: order.totalMinor,
      currency: order.currency,
      updatedAt: order.updatedAt.toISOString(),
    });
  }
}

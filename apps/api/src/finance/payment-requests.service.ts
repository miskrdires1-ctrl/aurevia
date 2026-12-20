import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import {
  CancelPaymentRequestDto,
  CreatePaymentDto,
  CreatePaymentRequestDto,
  ListPaymentRequestsQueryDto,
  PAYMENT_REQUEST_CHANNEL_METHODS,
  PaymentMethod,
  ReceivePaymentRequestDto,
  UploadPaymentProofDto,
} from './dto/finance.dto';
import { lockKey, Meta } from './finance.util';
import { getPaymentAdapter } from './payment-adapters/payment-adapters';
import { PaymentsService } from './payments.service';
import { ProvidersService } from './providers.service';

export interface PaymentRequestChannel {
  code: PaymentMethod;
  label: string;
  accountNumber: string;
  accountName: string | null;
  bankName: string | null;
  instructions: string | null;
}

const MAX_PROOF_BYTES = 8 * 1024 * 1024;
const MIN_PROOF_BYTES = 64;
const OPEN_REQUEST_STATUSES = ['SENT', 'PROOF_SUBMITTED'] as const;

const PAYMENT_REQUEST_INCLUDE = {
  requestedBy: { select: { id: true, firstName: true, lastName: true } },
  receivedBy: { select: { id: true, firstName: true, lastName: true } },
  proofUploadedBy: { select: { id: true, firstName: true, lastName: true } },
  payment: { select: { id: true, reference: true, methodKind: true, status: true, amountMinor: true, currency: true, providerReference: true, verifiedAt: true, verifiedSource: true } },
  proofDocument: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true, checksum: true, createdAt: true } },
  order: {
    select: {
      id: true,
      orderNumber: true,
      status: true,
      branchId: true,
      tableId: true,
      totalMinor: true,
      paidMinor: true,
      currency: true,
      table: { select: { id: true, name: true } },
    },
  },
} as const;

function detectImage(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'image/png';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/**
 * Guest payment requests: a cashier sends the bill to the guest's table with the business's
 * Telebirr / BOA / CBE Birr / bank account numbers; the guest pays; the cashier marks the money
 * received (records a real, verified Payment through PaymentsService — never a simulated one);
 * the waiter attaches a photo of the guest's transaction as proof.
 */
@Injectable()
export class PaymentRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly payments: PaymentsService,
    private readonly providers: ProvidersService,
  ) {}

  // ── Queries ──────────────────────────────────────────────────────────────

  async get(tenantId: string, id: string) {
    const row = await this.prisma.paymentRequest.findFirst({ where: { id, tenantId }, include: PAYMENT_REQUEST_INCLUDE });
    if (!row) throw new NotFoundException('Payment request not found');
    return this.toView(row);
  }

  async list(tenantId: string, query: ListPaymentRequestsQueryDto) {
    const where: Prisma.PaymentRequestWhereInput = {
      tenantId,
      ...(query.orderId ? { orderId: query.orderId } : {}),
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.status ? { status: { in: query.status.split(',') as Prisma.EnumPaymentRequestStatusFilter['in'] } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.paymentRequest.count({ where }),
      this.prisma.paymentRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
        include: PAYMENT_REQUEST_INCLUDE,
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, rows: rows.map((r) => this.toView(r)) };
  }

  private toView<T extends { proofDocumentId: string | null }>(row: T) {
    return { ...row, hasProof: Boolean(row.proofDocumentId), proofUrl: row.proofDocumentId ? `/payment-requests/${(row as unknown as { id: string }).id}/proof` : null };
  }

  // ── Channel snapshot ─────────────────────────────────────────────────────

  private async snapshotChannels(tenantId: string): Promise<PaymentRequestChannel[]> {
    const runtimes = await this.providers.runtimeMap(tenantId);
    const channels: PaymentRequestChannel[] = [];
    for (const code of PAYMENT_REQUEST_CHANNEL_METHODS) {
      const adapter = getPaymentAdapter(code);
      const rt = runtimes.get(code) ?? null;
      if (!adapter.availability(rt).available) continue;
      const cfg = (rt?.config ?? {}) as Record<string, unknown>;
      const str = (k: string) => (typeof cfg[k] === 'string' ? (cfg[k] as string).trim() : '');
      const accountNumber = str('accountNumber');
      if (!accountNumber) continue;
      channels.push({
        code,
        label: str('label') || adapter.label,
        accountNumber,
        accountName: str('accountName') || null,
        bankName: str('bankName') || null,
        instructions: str('instructions') || null,
      });
    }
    return channels;
  }

  // ── Send bill to guest ───────────────────────────────────────────────────

  async send(tenantId: string, dto: CreatePaymentRequestDto, user: AuthUser, meta: Meta) {
    const order = await this.prisma.order.findFirst({
      where: { id: dto.orderId, tenantId },
      select: { id: true, orderNumber: true, status: true, branchId: true, currency: true, totalMinor: true, paidMinor: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === 'CANCELLED') throw new ConflictException('Cancelled orders cannot be billed');
    if (order.totalMinor - order.paidMinor <= 0) throw new ConflictException('This bill is already fully paid — there is nothing to request');

    const channels = await this.snapshotChannels(tenantId);
    if (channels.length === 0) {
      throw new ConflictException('No payment account numbers are configured yet. Add your Telebirr, BOA, CBE or bank account under Finance → Payment methods first.');
    }

    const created = await this.prisma.$transaction(async (tx) => {
      await lockKey(tx, `pay-request:${order.id}`);
      const fresh = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { totalMinor: true, paidMinor: true, status: true } });
      if (fresh.status === 'CANCELLED') throw new ConflictException('Cancelled orders cannot be billed');
      const due = fresh.totalMinor - fresh.paidMinor;
      if (due <= 0) throw new ConflictException('This bill is already fully paid — there is nothing to request');

      // A new request supersedes any earlier one that is still awaiting payment.
      await tx.paymentRequest.updateMany({
        where: { tenantId, orderId: order.id, status: { in: [...OPEN_REQUEST_STATUSES] } },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'Superseded by a newer payment request' },
      });
      const req = await tx.paymentRequest.create({
        data: {
          tenantId,
          branchId: order.branchId,
          orderId: order.id,
          amountMinor: due,
          currency: order.currency,
          status: 'SENT',
          channels: channels as unknown as Prisma.InputJsonValue,
          note: dto.note?.trim() || null,
          requestedById: user.userId,
        },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: 'payment_request.sent',
          entityType: 'PaymentRequest',
          entityId: req.id,
          after: { orderId: order.id, orderNumber: order.orderNumber, amountMinor: req.amountMinor, channels: channels.map((c) => c.code), status: req.status },
          ...meta,
        },
        tx,
      );
      return req;
    });

    await this.emit(tenantId, 'payment_request.sent', created.id);
    return this.get(tenantId, created.id);
  }

  // ── Cancel ───────────────────────────────────────────────────────────────

  async cancel(tenantId: string, id: string, dto: CancelPaymentRequestDto, user: AuthUser, meta: Meta) {
    const req = await this.prisma.paymentRequest.findFirst({ where: { id, tenantId }, select: { id: true, status: true, orderId: true } });
    if (!req) throw new NotFoundException('Payment request not found');
    if (!(OPEN_REQUEST_STATUSES as readonly string[]).includes(req.status)) {
      throw new ConflictException('Only a payment request that is still awaiting payment can be cancelled');
    }
    const res = await this.prisma.paymentRequest.updateMany({
      where: { id, tenantId, status: { in: [...OPEN_REQUEST_STATUSES] } },
      data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: dto.reason?.trim() || 'Cancelled by staff' },
    });
    if (res.count === 0) throw new ConflictException('The payment request changed state — refresh and try again');
    await this.audit.log({
      tenantId,
      actorUserId: user.userId,
      action: 'payment_request.cancelled',
      entityType: 'PaymentRequest',
      entityId: id,
      before: { status: req.status },
      after: { status: 'CANCELLED', reason: dto.reason?.trim() || null },
      ...meta,
    });
    await this.emit(tenantId, 'payment_request.cancelled', id);
    return this.get(tenantId, id);
  }

  // ── Cashier marks the money received ─────────────────────────────────────

  async receive(tenantId: string, id: string, dto: ReceivePaymentRequestDto, user: AuthUser, meta: Meta) {
    const req = await this.prisma.paymentRequest.findFirst({
      where: { id, tenantId },
      include: { order: { select: { id: true, orderNumber: true, status: true, totalMinor: true, paidMinor: true, currency: true } } },
    });
    if (!req) throw new NotFoundException('Payment request not found');
    if (req.status === 'RECEIVED') throw new ConflictException('The money was already marked as received for this request — waiting for the waiter’s transaction photo');
    if (req.status === 'COMPLETED') throw new ConflictException('This payment request is already completed');
    if (req.status === 'CANCELLED') throw new ConflictException('This payment request was cancelled — send a new one to the guest');
    if (req.paymentId) throw new ConflictException('This payment request is already linked to a payment');

    const channels = ((req.channels as unknown as PaymentRequestChannel[]) ?? []).filter((c) => c && typeof c.code === 'string');
    if (!channels.some((c) => c.code === dto.methodKind)) {
      throw new BadRequestException('Choose one of the payment methods that were offered to the guest on this request');
    }
    if (req.order.status === 'CANCELLED') throw new ConflictException('Cancelled orders cannot be paid');
    const due = req.order.totalMinor - req.order.paidMinor;
    if (due <= 0) throw new ConflictException('This bill is already fully paid');
    if (due !== req.amountMinor) {
      throw new ConflictException(`The amount due changed since this request was sent — send a new payment request for the current balance`);
    }

    // Atomically claim the request so two cashiers cannot both mark it received.
    const finalStatus = req.proofDocumentId ? 'COMPLETED' : 'RECEIVED';
    const now = new Date();
    const claim = await this.prisma.paymentRequest.updateMany({
      where: { id, tenantId, status: { in: [...OPEN_REQUEST_STATUSES] } },
      data: { status: finalStatus, receivedById: user.userId, receivedAt: now, receiveNote: dto.note?.trim() || null },
    });
    if (claim.count === 0) throw new ConflictException('This payment request was already handled — refresh and try again');

    const transactionRef = dto.transactionRef.trim();
    let paymentId: string;
    let paymentReference: string;
    let paymentStatus: string;
    try {
      const createDto: CreatePaymentDto = {
        orderId: req.orderId,
        methodKind: dto.methodKind,
        amountMinor: req.amountMinor,
        reference: transactionRef,
        notes: `Payment request ${id.slice(0, 8)} · transaction ref ${transactionRef}`,
      };
      // Deterministic idempotency key: a retry after a partial failure reuses the same Payment row.
      const payment = await this.payments.create(tenantId, createDto, user, meta, `payreq-${id}`);
      let finalPayment = payment;
      if (payment.status === 'PENDING' || payment.status === 'PROCESSING') {
        finalPayment = await this.payments.verify(tenantId, payment.id, { providerReference: transactionRef, note: dto.note?.trim() || undefined }, user, meta);
      } else if (payment.status !== 'COMPLETED' && payment.status !== 'PARTIALLY_REFUNDED') {
        throw new ConflictException(`The linked payment is ${payment.status.toLowerCase()} and cannot be completed — contact an administrator`);
      }
      paymentId = finalPayment.id;
      paymentReference = finalPayment.reference;
      paymentStatus = finalPayment.status;
    } catch (err) {
      // Release the claim so the cashier can correct the details and try again.
      await this.prisma.paymentRequest
        .updateMany({
          where: { id, tenantId, status: finalStatus, receivedAt: now },
          data: { status: req.status, receivedById: null, receivedAt: null, receiveNote: null },
        })
        .catch(() => undefined);
      throw err;
    }

    // The waiter may have uploaded the proof while the payment was being verified.
    const linked = await this.prisma.paymentRequest.updateMany({
      where: { id, tenantId, paymentId: null },
      data: { paymentId, status: finalStatus === 'COMPLETED' ? 'COMPLETED' : req.proofDocumentId ? 'COMPLETED' : 'RECEIVED' },
    });
    if (linked.count === 0) {
      await this.prisma.paymentRequest.updateMany({ where: { id, tenantId, paymentId: null }, data: { paymentId } });
    }

    await this.audit.log({
      tenantId,
      actorUserId: user.userId,
      action: 'payment_request.received',
      entityType: 'PaymentRequest',
      entityId: id,
      before: { status: req.status },
      after: { status: finalStatus, paymentId, paymentReference, paymentStatus, methodKind: dto.methodKind, transactionRef, amountMinor: req.amountMinor },
      ...meta,
    });
    await this.emit(tenantId, 'payment_request.received', id);
    return this.get(tenantId, id);
  }

  // ── Waiter proof photo ───────────────────────────────────────────────────

  async uploadProof(tenantId: string, id: string, dto: UploadPaymentProofDto, user: AuthUser, meta: Meta) {
    const req = await this.prisma.paymentRequest.findFirst({
      where: { id, tenantId },
      select: { id: true, orderId: true, branchId: true, status: true, proofDocumentId: true },
    });
    if (!req) throw new NotFoundException('Payment request not found');
    if (req.status === 'COMPLETED') throw new ConflictException('This payment request is already completed with a proof photo on file');
    if (req.status === 'CANCELLED') throw new ConflictException('This payment request was cancelled');

    const raw = dto.imageBase64.replace(/^data:image\/[a-z+]+;base64,/i, '').replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) throw new BadRequestException('imageBase64 must be valid base64 image data');
    const buf = Buffer.from(raw, 'base64');
    if (buf.length < MIN_PROOF_BYTES) throw new BadRequestException('The photo is empty or unreadable — take the photo again');
    if (buf.length > MAX_PROOF_BYTES) throw new BadRequestException('The photo is too large (max 8 MB) — retake it at a lower resolution');
    const detected = detectImage(buf);
    if (!detected) throw new BadRequestException('Only JPEG, PNG or WebP photos are accepted');
    if (detected !== dto.mimeType) throw new BadRequestException('The file content does not match the declared image type');

    const checksum = createHash('sha256').update(buf).digest('hex');
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.paymentRequest.findFirst({ where: { id, tenantId }, select: { id: true, status: true, proofDocumentId: true } });
      if (!fresh) throw new NotFoundException('Payment request not found');
      if (fresh.status === 'COMPLETED') throw new ConflictException('This payment request is already completed with a proof photo on file');
      if (fresh.status === 'CANCELLED') throw new ConflictException('This payment request was cancelled');

      let documentId: string;
      if (fresh.proofDocumentId) {
        const replaced = await tx.documentUpload.updateMany({
          where: { id: fresh.proofDocumentId, tenantId },
          data: { fileName: `transaction-photo.${EXT[detected]}`, mimeType: detected, sizeBytes: buf.length, checksum, data: new Uint8Array(buf), uploadedById: user.userId },
        });
        if (replaced.count === 0) {
          const doc = await tx.documentUpload.create({
            data: { tenantId, type: 'OTHER', fileName: `transaction-photo.${EXT[detected]}`, mimeType: detected, sizeBytes: buf.length, storageKey: `db://document_uploads/payment-proof/${tenantId}/${randomUUID()}`, checksum, data: new Uint8Array(buf), uploadedById: user.userId },
            select: { id: true },
          });
          documentId = doc.id;
        } else {
          documentId = fresh.proofDocumentId;
        }
      } else {
        const doc = await tx.documentUpload.create({
          data: { tenantId, type: 'OTHER', fileName: `transaction-photo.${EXT[detected]}`, mimeType: detected, sizeBytes: buf.length, storageKey: `db://document_uploads/payment-proof/${tenantId}/${randomUUID()}`, checksum, data: new Uint8Array(buf), uploadedById: user.userId },
          select: { id: true },
        });
        documentId = doc.id;
      }

      const nextStatus = fresh.status === 'RECEIVED' ? 'COMPLETED' : 'PROOF_SUBMITTED';
      await tx.paymentRequest.update({
        where: { id },
        data: { proofDocumentId: documentId, proofUploadedById: user.userId, proofUploadedAt: now, proofNote: dto.note?.trim() || null, status: nextStatus },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: 'payment_request.proof_uploaded',
          entityType: 'PaymentRequest',
          entityId: id,
          before: { status: fresh.status },
          after: { status: nextStatus, mimeType: detected, sizeBytes: buf.length, checksum, documentId },
          ...meta,
        },
        tx,
      );
      return nextStatus;
    });

    await this.emit(tenantId, 'payment_request.proof_uploaded', id);
    return this.get(tenantId, id);
  }

  async proof(tenantId: string, id: string) {
    const req = await this.prisma.paymentRequest.findFirst({ where: { id, tenantId }, select: { proofDocumentId: true } });
    if (!req) throw new NotFoundException('Payment request not found');
    if (!req.proofDocumentId) throw new NotFoundException('No proof photo has been uploaded for this payment request yet');
    const doc = await this.prisma.documentUpload.findFirst({ where: { id: req.proofDocumentId, tenantId }, select: { mimeType: true, fileName: true, data: true } });
    if (!doc?.data) throw new NotFoundException('No proof photo has been uploaded for this payment request yet');
    return { mimeType: doc.mimeType, fileName: doc.fileName, data: Buffer.from(doc.data) };
  }

  // ── Realtime ─────────────────────────────────────────────────────────────

  async emit(tenantId: string, event: string, id: string) {
    const r = await this.prisma.paymentRequest.findFirst({
      where: { id, tenantId },
      select: { id: true, orderId: true, branchId: true, status: true, amountMinor: true, currency: true, proofDocumentId: true, paymentId: true, updatedAt: true },
    });
    if (!r) return;
    const payload = {
      id: r.id,
      orderId: r.orderId,
      branchId: r.branchId,
      status: r.status,
      amountMinor: r.amountMinor,
      currency: r.currency,
      hasProof: Boolean(r.proofDocumentId),
      paymentId: r.paymentId,
      updatedAt: r.updatedAt.toISOString(),
    };
    if (event !== 'payment_request.updated') this.realtime.emitToTenant(tenantId, event, payload);
    this.realtime.emitToTenant(tenantId, 'payment_request.updated', payload);
  }
}

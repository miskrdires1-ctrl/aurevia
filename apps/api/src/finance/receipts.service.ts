import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ReceiptType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ListReceiptsQueryDto } from './dto/finance.dto';
import { Tx, lockKey, pad6 } from './finance.util';

export interface IssueReceiptInput {
  tenantId: string;
  branchId: string;
  orderId?: string | null;
  paymentId?: string | null;
  shiftId?: string | null;
  type: ReceiptType;
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  serviceMinor: number;
  taxMinor: number;
  totalMinor: number;
  snapshot: Record<string, unknown>;
  issuedById?: string | null;
}

@Injectable()
export class ReceiptsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Receipts are immutable once issued (append-only trigger): the rendered snapshot is stored with the row. */
  async issue(tx: Tx, input: IssueReceiptInput) {
    await lockKey(tx, `rcp-seq:${input.tenantId}`);
    const count = await tx.receipt.count({ where: { tenantId: input.tenantId } });
    return tx.receipt.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        orderId: input.orderId ?? null,
        paymentId: input.paymentId ?? null,
        shiftId: input.shiftId ?? null,
        receiptNumber: `RCP-${pad6(count + 1)}`,
        type: input.type,
        currency: input.currency,
        subtotalMinor: input.subtotalMinor,
        discountMinor: input.discountMinor,
        serviceMinor: input.serviceMinor,
        taxMinor: input.taxMinor,
        totalMinor: input.totalMinor,
        snapshot: input.snapshot as Prisma.InputJsonValue,
        issuedById: input.issuedById ?? null,
      },
    });
  }

  async list(tenantId: string, query: ListReceiptsQueryDto) {
    const where: Prisma.ReceiptWhereInput = { tenantId };
    if (query.orderId) where.orderId = query.orderId;
    if (query.paymentId) where.paymentId = query.paymentId;
    if (query.type) where.type = query.type;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.receipt.count({ where }),
      this.prisma.receipt.findMany({
        where,
        orderBy: { issuedAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
        include: {
          order: { select: { id: true, orderNumber: true } },
          payment: { select: { id: true, reference: true, methodKind: true, status: true } },
          shift: { select: { id: true, openedAt: true, closedAt: true } },
        },
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, rows };
  }

  async get(tenantId: string, id: string) {
    const receipt = await this.prisma.receipt.findFirst({
      where: { id, tenantId },
      include: {
        branch: { select: { id: true, name: true } },
        order: { select: { id: true, orderNumber: true } },
        payment: { select: { id: true, reference: true, methodKind: true, status: true } },
        issuedBy: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    if (!receipt) throw new NotFoundException('Receipt not found');
    return receipt;
  }
}

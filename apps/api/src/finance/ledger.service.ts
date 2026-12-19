import { Injectable } from '@nestjs/common';
import { FinancialDirection, FinancialTransactionType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ListLedgerQueryDto } from './dto/finance.dto';
import { Tx, dateFilter } from './finance.util';

export interface LedgerEntryInput {
  tenantId: string;
  branchId?: string | null;
  shiftId?: string | null;
  type: FinancialTransactionType;
  direction: FinancialDirection;
  amountMinor: number;
  currency?: string;
  referenceType?: string | null;
  referenceId?: string | null;
  description: string;
  occurredAt?: Date;
  createdById?: string | null;
}

/**
 * Append-only financial ledger. Rows are only ever inserted (the database trigger blocks
 * UPDATE/DELETE); corrections are posted as ADJUSTMENT entries.
 */
@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  async post(tx: Tx, input: LedgerEntryInput) {
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor < 0) {
      throw new Error('Ledger amount must be a non-negative integer in minor units');
    }
    if (input.amountMinor === 0) return null;
    return tx.financialTransaction.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId ?? null,
        shiftId: input.shiftId ?? null,
        type: input.type,
        direction: input.direction,
        amountMinor: input.amountMinor,
        currency: input.currency ?? 'ETB',
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        description: input.description,
        occurredAt: input.occurredAt ?? new Date(),
        createdById: input.createdById ?? null,
      },
    });
  }

  async list(tenantId: string, query: ListLedgerQueryDto) {
    const where: Prisma.FinancialTransactionWhereInput = { tenantId };
    if (query.branchId) where.branchId = query.branchId;
    if (query.type) where.type = query.type;
    const occurredAt = dateFilter(query.from, query.to);
    if (occurredAt) where.occurredAt = occurredAt;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.financialTransaction.count({ where }),
      this.prisma.financialTransaction.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
        include: { branch: { select: { id: true, name: true } } },
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, rows };
  }
}

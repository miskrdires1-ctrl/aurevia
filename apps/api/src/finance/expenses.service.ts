import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { CreateExpenseDto, ListExpensesQueryDto, VoidExpenseDto } from './dto/finance.dto';
import { Meta, parseDay } from './finance.util';
import { LedgerService } from './ledger.service';

const EXPENSE_INCLUDE = {
  branch: { select: { id: true, name: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.ExpenseInclude;

@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
  ) {}

  async list(tenantId: string, query: ListExpensesQueryDto) {
    const where: Prisma.ExpenseWhereInput = { tenantId };
    if (query.branchId) where.branchId = query.branchId;
    if (query.status) where.status = query.status;
    if (query.category) where.category = { contains: query.category.trim(), mode: 'insensitive' };
    if (query.from || query.to) {
      where.expenseDate = {
        ...(query.from ? { gte: parseDay(query.from, 'from').start } : {}),
        ...(query.to ? { lte: parseDay(query.to, 'to').start } : {}),
      };
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.expense.count({ where }),
      this.prisma.expense.findMany({
        where,
        orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
        include: EXPENSE_INCLUDE,
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, rows };
  }

  async get(tenantId: string, id: string) {
    const expense = await this.prisma.expense.findFirst({ where: { id, tenantId }, include: EXPENSE_INCLUDE });
    if (!expense) throw new NotFoundException('Expense not found');
    return expense;
  }

  async create(tenantId: string, dto: CreateExpenseDto, user: AuthUser, meta: Meta) {
    const day = parseDay(dto.expenseDate, 'expenseDate');
    if (dto.branchId) {
      const branch = await this.prisma.branch.findFirst({ where: { id: dto.branchId, tenantId, deletedAt: null }, select: { id: true } });
      if (!branch) throw new NotFoundException('Branch not found');
    }
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } });
    const id = await this.prisma.$transaction(async (tx) => {
      const expense = await tx.expense.create({
        data: {
          tenantId,
          branchId: dto.branchId ?? null,
          category: dto.category.trim(),
          description: dto.description.trim(),
          amountMinor: dto.amountMinor,
          currency: tenant.currency,
          status: 'RECORDED',
          expenseDate: day.start,
          paidFrom: dto.paidFrom?.trim() || null,
          createdById: user.userId,
        },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: 'expense.recorded',
          entityType: 'Expense',
          entityId: expense.id,
          after: { category: expense.category, description: expense.description, amountMinor: expense.amountMinor, expenseDate: day.day, branchId: expense.branchId, status: 'RECORDED' },
          ...meta,
        },
        tx,
      );
      return expense.id;
    });
    return this.get(tenantId, id);
  }

  /** Approving posts the EXPENSE debit to the append-only ledger. */
  async approve(tenantId: string, id: string, user: AuthUser, meta: Meta) {
    const existing = await this.prisma.expense.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Expense not found');
    if (existing.status !== 'RECORDED') throw new ConflictException(`A ${existing.status.toLowerCase()} expense cannot be approved`);
    if (existing.createdById === user.userId) {
      throw new ForbiddenException('An expense must be approved by a different user than the one who recorded it');
    }
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.expense.updateMany({ where: { id, tenantId, status: 'RECORDED' }, data: { status: 'APPROVED', approvedById: user.userId } });
      if (res.count === 0) throw new ConflictException('The expense changed state — refresh and try again');
      await this.ledger.post(tx, {
        tenantId,
        branchId: existing.branchId,
        type: 'EXPENSE',
        direction: 'DEBIT',
        amountMinor: existing.amountMinor,
        currency: existing.currency,
        referenceType: 'expense',
        referenceId: existing.id,
        description: `Expense · ${existing.category}: ${existing.description}`,
        createdById: user.userId,
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: 'expense.approved',
          entityType: 'Expense',
          entityId: id,
          before: { status: 'RECORDED' },
          after: { status: 'APPROVED', amountMinor: existing.amountMinor, category: existing.category },
          ...meta,
        },
        tx,
      );
    });
    return this.get(tenantId, id);
  }

  /** Voiding an approved expense is corrected with an ADJUSTMENT credit — the original expense row stays in the ledger. */
  async void(tenantId: string, id: string, dto: VoidExpenseDto, user: AuthUser, meta: Meta) {
    const existing = await this.prisma.expense.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Expense not found');
    if (existing.status === 'VOID') throw new ConflictException('This expense is already void');
    const reason = dto.reason?.trim() || null;
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.expense.updateMany({ where: { id, tenantId, status: existing.status }, data: { status: 'VOID' } });
      if (res.count === 0) throw new ConflictException('The expense changed state — refresh and try again');
      if (existing.status === 'APPROVED') {
        await this.ledger.post(tx, {
          tenantId,
          branchId: existing.branchId,
          type: 'ADJUSTMENT',
          direction: 'CREDIT',
          amountMinor: existing.amountMinor,
          currency: existing.currency,
          referenceType: 'expense',
          referenceId: existing.id,
          description: `Void expense · ${existing.category}: ${existing.description}${reason ? ` — ${reason}` : ''}`,
          createdById: user.userId,
        });
      }
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: 'expense.voided',
          entityType: 'Expense',
          entityId: id,
          before: { status: existing.status },
          after: { status: 'VOID', reason, adjustmentPosted: existing.status === 'APPROVED' },
          ...meta,
        },
        tx,
      );
    });
    return this.get(tenantId, id);
  }
}

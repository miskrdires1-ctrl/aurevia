import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient | PrismaService;

export interface AuditInput {
  tenantId?: string | null;
  actorUserId?: string | null;
  actorType?: 'USER' | 'PLATFORM_ADMIN' | 'GUEST' | 'SYSTEM';
  action: string;
  entityType?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  metadata?: unknown;
  ipAddress?: string;
  userAgent?: string;
}

export interface AuditListQuery {
  page: number;
  pageSize: number;
  action?: string;
  entityType?: string;
  actorUserId?: string;
  from?: Date;
  to?: Date;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Append an audit record. Pass the transaction client when the audit must be atomic with the change. */
  async log(input: AuditInput, tx?: Tx): Promise<void> {
    const client = tx ?? this.prisma;
    const data: Prisma.AuditLogUncheckedCreateInput = {
      tenantId: input.tenantId ?? null,
      actorUserId: input.actorUserId ?? null,
      actorType: input.actorType ?? 'USER',
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      before: (input.before ?? undefined) as Prisma.InputJsonValue | undefined,
      after: (input.after ?? undefined) as Prisma.InputJsonValue | undefined,
      metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    };
    try {
      await client.auditLog.create({ data });
    } catch (err) {
      if (tx) throw err; // keep the business transaction atomic
      this.logger.error(`Failed to write audit log (${input.action}): ${(err as Error).message}`);
    }
  }

  async list(tenantId: string, query: AuditListQuery) {
    const where: Prisma.AuditLogWhereInput = { tenantId };
    if (query.action) where.action = { contains: query.action, mode: 'insensitive' };
    if (query.entityType) where.entityType = query.entityType;
    if (query.actorUserId) where.actorUserId = query.actorUserId;
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, rows };
  }
}

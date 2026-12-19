import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TenantStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PlatformService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listActivePlans() {
    return this.prisma.subscriptionPlan.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
      select: {
        code: true,
        name: true,
        description: true,
        priceMonthlyMinor: true,
        currency: true,
        trialDays: true,
        features: true,
        maxBranches: true,
        maxUsers: true,
        maxRooms: true,
      },
    });
  }

  async overview() {
    const [tenantTotal, tenantsByStatus, users, branches, subsByStatus, subsByPlan, plans, activeSubs] = await Promise.all([
      this.prisma.tenant.count({ where: { deletedAt: null } }),
      this.prisma.tenant.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.user.count({ where: { isPlatformAdmin: false, deletedAt: null } }),
      this.prisma.branch.count({ where: { deletedAt: null } }),
      this.prisma.subscription.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.subscription.groupBy({ by: ['planId'], _count: { _all: true }, where: { status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'] } } }),
      this.prisma.subscriptionPlan.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.prisma.subscription.findMany({ where: { status: 'ACTIVE' }, include: { plan: { select: { priceMonthlyMinor: true } } } }),
    ]);
    const planById = new Map(plans.map((p) => [p.id, p]));
    const mrrMinor = activeSubs.reduce((sum, s) => sum + s.plan.priceMonthlyMinor, 0);
    return {
      tenants: {
        total: tenantTotal,
        byStatus: Object.fromEntries(tenantsByStatus.map((r) => [r.status, r._count._all])),
      },
      users,
      branches,
      subscriptions: {
        byStatus: Object.fromEntries(subsByStatus.map((r) => [r.status, r._count._all])),
        byPlan: subsByPlan.map((r) => ({
          planCode: planById.get(r.planId)?.code ?? 'UNKNOWN',
          planName: planById.get(r.planId)?.name ?? 'Unknown',
          count: r._count._all,
        })),
      },
      mrrMinor,
      currency: 'ETB',
      activeSubscriptions: activeSubs.length,
    };
  }

  async listTenants(query: { page: number; pageSize: number; search?: string; status?: TenantStatus }) {
    const where: Prisma.TenantWhereInput = { deletedAt: null };
    if (query.status) where.status = query.status;
    if (query.search?.trim()) {
      const s = query.search.trim();
      where.OR = [{ name: { contains: s, mode: 'insensitive' } }, { slug: { contains: s, mode: 'insensitive' } }];
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.tenant.count({ where }),
      this.prisma.tenant.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          subscriptions: { orderBy: { createdAt: 'desc' }, take: 1, include: { plan: { select: { code: true, name: true } } } },
          _count: { select: { branches: true, users: true } },
        },
      }),
    ]);
    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      rows: rows.map((t) => ({
        id: t.id,
        name: t.name,
        slug: t.slug,
        businessType: t.businessType,
        status: t.status,
        currency: t.currency,
        createdAt: t.createdAt,
        branches: t._count.branches,
        users: t._count.users,
        subscription: t.subscriptions[0]
          ? {
              planCode: t.subscriptions[0].plan.code,
              planName: t.subscriptions[0].plan.name,
              status: t.subscriptions[0].status,
              trialEndsAt: t.subscriptions[0].trialEndsAt,
              currentPeriodEnd: t.subscriptions[0].currentPeriodEnd,
            }
          : null,
      })),
    };
  }

  async updateTenantStatus(id: string, status: TenantStatus, actor: AuthUser, meta: { ipAddress?: string; userAgent?: string }) {
    const tenant = await this.prisma.tenant.findFirst({ where: { id, deletedAt: null } });
    if (!tenant) throw new NotFoundException('Tenant not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.tenant.update({ where: { id }, data: { status } });
      if (status !== 'ACTIVE') {
        await tx.session.updateMany({ where: { tenantId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      await this.audit.log(
        {
          tenantId: id,
          actorUserId: actor.userId,
          actorType: 'PLATFORM_ADMIN',
          action: 'platform.tenant_status_changed',
          entityType: 'Tenant',
          entityId: id,
          before: { status: tenant.status },
          after: { status },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });
    return { id, status };
  }
}

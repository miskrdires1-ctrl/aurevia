import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateTenantDto } from './dto/tenant.dto';

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getCurrent(tenantId: string) {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId, deletedAt: null },
      include: {
        branches: { where: { deletedAt: null }, orderBy: { name: 'asc' } },
        subscriptions: { orderBy: { createdAt: 'desc' }, take: 1, include: { plan: true } },
        _count: { select: { users: true, branches: true } },
      },
    });
    if (!tenant) throw new NotFoundException('Business not found');
    const subscription = tenant.subscriptions[0];
    return {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      businessType: tenant.businessType,
      status: tenant.status,
      currency: tenant.currency,
      timezone: tenant.timezone,
      locale: tenant.locale,
      taxRateBps: tenant.taxRateBps,
      serviceChargeBps: tenant.serviceChargeBps,
      phone: tenant.phone,
      email: tenant.email,
      address: tenant.address,
      logoUrl: tenant.logoUrl,
      createdAt: tenant.createdAt,
      counts: { users: tenant._count.users, branches: tenant._count.branches },
      subscription: subscription
        ? {
            planCode: subscription.plan.code,
            planName: subscription.plan.name,
            status: subscription.status,
            trialEndsAt: subscription.trialEndsAt,
            currentPeriodEnd: subscription.currentPeriodEnd,
            graceEndsAt: subscription.graceEndsAt,
            features: subscription.plan.features,
            maxBranches: subscription.plan.maxBranches,
            maxUsers: subscription.plan.maxUsers,
            maxRooms: subscription.plan.maxRooms,
          }
        : null,
    };
  }

  async updateCurrent(tenantId: string, dto: UpdateTenantDto, actor: AuthUser, meta: { ipAddress?: string; userAgent?: string }) {
    if (dto.timezone) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: dto.timezone });
      } catch {
        throw new BadRequestException('Invalid IANA timezone');
      }
    }
    if (dto.currency) dto.currency = dto.currency.toUpperCase();

    const before = await this.prisma.tenant.findFirst({ where: { id: tenantId, deletedAt: null } });
    if (!before) throw new NotFoundException('Business not found');

    // Only allow whitelisted, defined fields through.
    const data: Prisma.TenantUpdateInput = {};
    for (const key of ['name', 'phone', 'email', 'address', 'currency', 'timezone', 'locale', 'taxRateBps', 'serviceChargeBps', 'logoUrl'] as const) {
      if (dto[key] !== undefined) (data as Record<string, unknown>)[key] = dto[key];
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.tenant.update({ where: { id: tenantId }, data });
      await this.audit.log(
        {
          tenantId,
          actorUserId: actor.userId,
          action: 'tenant.updated',
          entityType: 'Tenant',
          entityId: tenantId,
          before: { name: before.name, currency: before.currency, timezone: before.timezone, locale: before.locale, taxRateBps: before.taxRateBps, serviceChargeBps: before.serviceChargeBps },
          after: { name: next.name, currency: next.currency, timezone: next.timezone, locale: next.locale, taxRateBps: next.taxRateBps, serviceChargeBps: next.serviceChargeBps },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
      return next;
    });
    return this.getCurrent(updated.id);
  }
}

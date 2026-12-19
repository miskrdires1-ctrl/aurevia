import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { CreateBranchDto, UpdateBranchDto } from './dto/branch.dto';

interface Meta {
  ipAddress?: string;
  userAgent?: string;
}

@Injectable()
export class BranchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string) {
    return this.prisma.branch.findMany({
      where: { tenantId, deletedAt: null },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async create(tenantId: string, dto: CreateBranchDto, actor: AuthUser, meta: Meta) {
    const code = dto.code.trim().toUpperCase();
    const counts = await this.prisma.branch.count({ where: { tenantId, deletedAt: null } });

    // Subscription enforcement is kept separate from business data: it only gates creation.
    const subscription = await this.prisma.subscription.findFirst({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      include: { plan: true },
    });
    if (subscription?.plan.maxBranches != null && counts >= subscription.plan.maxBranches) {
      throw new ForbiddenException(
        `Your ${subscription.plan.name} plan allows up to ${subscription.plan.maxBranches} branch(es). Upgrade to add more.`,
      );
    }

    const duplicate = await this.prisma.branch.findFirst({ where: { tenantId, code } });
    if (duplicate) throw new ConflictException(`Branch code ${code} is already in use`);

    const branch = await this.prisma.branch.create({
      data: {
        tenantId,
        name: dto.name.trim(),
        code,
        address: dto.address,
        phone: dto.phone,
        timezone: dto.timezone,
      },
    });
    await this.audit.log({
      tenantId,
      actorUserId: actor.userId,
      action: 'branch.created',
      entityType: 'Branch',
      entityId: branch.id,
      after: { name: branch.name, code: branch.code },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return branch;
  }

  async update(tenantId: string, id: string, dto: UpdateBranchDto, actor: AuthUser, meta: Meta) {
    const existing = await this.prisma.branch.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Branch not found');

    const branch = await this.prisma.branch.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        address: dto.address,
        phone: dto.phone,
        timezone: dto.timezone,
        isActive: dto.isActive,
      },
    });
    await this.audit.log({
      tenantId,
      actorUserId: actor.userId,
      action: 'branch.updated',
      entityType: 'Branch',
      entityId: branch.id,
      before: { name: existing.name, isActive: existing.isActive },
      after: { name: branch.name, isActive: branch.isActive },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return branch;
  }

  async remove(tenantId: string, id: string, actor: AuthUser, meta: Meta) {
    const existing = await this.prisma.branch.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Branch not found');
    const active = await this.prisma.branch.count({ where: { tenantId, deletedAt: null } });
    if (active <= 1) throw new BadRequestException('At least one branch is required');

    await this.prisma.$transaction(async (tx) => {
      await tx.branch.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
      await this.audit.log(
        {
          tenantId,
          actorUserId: actor.userId,
          action: 'branch.archived',
          entityType: 'Branch',
          entityId: id,
          before: { name: existing.name, code: existing.code },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });
    return { success: true };
  }
}

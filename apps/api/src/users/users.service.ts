import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { OWNER_ROLE_CODE, TENANT_PERMISSION_CODES } from '../rbac/rbac.constants';
import {
  AssignRolesDto,
  CreateUserDto,
  ListUsersQueryDto,
  UpdateRolePermissionsDto,
  UpdateUserDto,
} from './dto/user.dto';

interface Meta {
  ipAddress?: string;
  userAgent?: string;
}

const PUBLIC_USER_SELECT = {
  id: true,
  tenantId: true,
  email: true,
  phone: true,
  firstName: true,
  lastName: true,
  status: true,
  isPlatformAdmin: true,
  lastLoginAt: true,
  lockedUntil: true,
  createdAt: true,
  updatedAt: true,
  userRoles: { include: { role: { select: { id: true, code: true, name: true } } } },
} satisfies Prisma.UserSelect;

function shapeUser<T extends { userRoles?: { role: { id: string; code: string; name: string } }[] }>(user: T) {
  const { userRoles = [], ...rest } = user;
  return {
    ...rest,
    roles: userRoles.map((ur) => ur.role),
    roleCodes: userRoles.map((ur) => ur.role.code),
  };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, query: ListUsersQueryDto) {
    const where: Prisma.UserWhereInput = { tenantId, deletedAt: null };
    if (query.status) where.status = query.status;
    if (query.search?.trim()) {
      const s = query.search.trim();
      where.OR = [
        { firstName: { contains: s, mode: 'insensitive' } },
        { lastName: { contains: s, mode: 'insensitive' } },
        { email: { contains: s, mode: 'insensitive' } },
      ];
    }
    if (query.role) where.userRoles = { some: { role: { code: query.role } } };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        select: PUBLIC_USER_SELECT,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, rows: rows.map(shapeUser) };
  }

  async get(tenantId: string, id: string) {
    const user = await this.prisma.user.findFirst({ where: { id, tenantId, deletedAt: null }, select: PUBLIC_USER_SELECT });
    if (!user) throw new NotFoundException('User not found');
    return shapeUser(user);
  }

  private async resolveRoles(tenantId: string, codes: string[]) {
    const unique = [...new Set(codes.map((c) => c.trim().toUpperCase()))];
    if (!unique.length) return [];
    const roles = await this.prisma.role.findMany({ where: { tenantId, code: { in: unique } } });
    const found = new Set(roles.map((r) => r.code));
    const missing = unique.filter((c) => !found.has(c));
    if (missing.length) throw new BadRequestException(`Unknown role(s): ${missing.join(', ')}`);
    return roles;
  }

  async create(tenantId: string, dto: CreateUserDto, actor: AuthUser, meta: Meta) {
    this.passwords.assertPolicy(dto.password);
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) throw new ConflictException('A user with this email already exists');

    const roles = await this.resolveRoles(tenantId, dto.roleCodes ?? []);
    if (roles.some((r) => r.code === OWNER_ROLE_CODE) && !actor.isPlatformAdmin) {
      const isOwner = actor.roles.includes(OWNER_ROLE_CODE);
      if (!isOwner) throw new ForbiddenException('Only a Business Owner can assign the Business Owner role');
    }

    // Subscription seat limit (separate from business data).
    const subscription = await this.prisma.subscription.findFirst({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      include: { plan: true },
    });
    if (subscription?.plan.maxUsers != null) {
      const count = await this.prisma.user.count({ where: { tenantId, deletedAt: null, status: { in: ['ACTIVE', 'INVITED'] } } });
      if (count >= subscription.plan.maxUsers) {
        throw new ForbiddenException(`Your ${subscription.plan.name} plan allows up to ${subscription.plan.maxUsers} users. Upgrade to add more.`);
      }
    }

    const passwordHash = await this.passwords.hash(dto.password);
    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          tenantId,
          email,
          phone: dto.phone,
          passwordHash,
          firstName: dto.firstName.trim(),
          lastName: dto.lastName.trim(),
          status: 'ACTIVE',
        },
      });
      if (roles.length) {
        await tx.userRole.createMany({ data: roles.map((r) => ({ userId: created.id, roleId: r.id })) });
      }
      await this.audit.log(
        {
          tenantId,
          actorUserId: actor.userId,
          action: 'user.created',
          entityType: 'User',
          entityId: created.id,
          after: { email, roleCodes: roles.map((r) => r.code) },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
      return tx.user.findUniqueOrThrow({ where: { id: created.id }, select: PUBLIC_USER_SELECT });
    });
    return shapeUser(user);
  }

  async update(tenantId: string, id: string, dto: UpdateUserDto, actor: AuthUser, meta: Meta) {
    const existing = await this.prisma.user.findFirst({ where: { id, tenantId, deletedAt: null }, select: PUBLIC_USER_SELECT });
    if (!existing) throw new NotFoundException('User not found');
    if (id === actor.userId && dto.status && dto.status !== 'ACTIVE') {
      throw new BadRequestException('You cannot suspend or disable your own account');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.user.update({
        where: { id },
        data: {
          firstName: dto.firstName?.trim(),
          lastName: dto.lastName?.trim(),
          phone: dto.phone,
          status: dto.status,
        },
        select: PUBLIC_USER_SELECT,
      });
      if (dto.status && dto.status !== 'ACTIVE') {
        await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      await this.audit.log(
        {
          tenantId,
          actorUserId: actor.userId,
          action: 'user.updated',
          entityType: 'User',
          entityId: id,
          before: { firstName: existing.firstName, lastName: existing.lastName, phone: existing.phone, status: existing.status },
          after: { firstName: next.firstName, lastName: next.lastName, phone: next.phone, status: next.status },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
      return next;
    });
    return shapeUser(updated);
  }

  async assignRoles(tenantId: string, id: string, dto: AssignRolesDto, actor: AuthUser, meta: Meta) {
    if (id === actor.userId) throw new BadRequestException('You cannot change your own roles');
    const target = await this.prisma.user.findFirst({
      where: { id, tenantId, deletedAt: null },
      select: { id: true, userRoles: { include: { role: true } } },
    });
    if (!target) throw new NotFoundException('User not found');

    const roles = await this.resolveRoles(tenantId, dto.roleCodes);
    if (!actor.isPlatformAdmin && !actor.roles.includes(OWNER_ROLE_CODE)) {
      const ownerRole = await this.prisma.role.findFirst({ where: { tenantId, code: OWNER_ROLE_CODE }, select: { id: true } });
      const includesOwner = ownerRole && roles.some((r) => r.id === ownerRole.id);
      if (includesOwner) throw new ForbiddenException('Only a Business Owner can assign the Business Owner role');
      const targetIsOwner = target.userRoles.some((ur) => ur.role.code === OWNER_ROLE_CODE);
      if (targetIsOwner) throw new ForbiddenException('Only a Business Owner can change a Business Owner\'s roles');
    }
    if (!roles.length) throw new BadRequestException('A user must have at least one role');

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.userRole.deleteMany({ where: { userId: id } });
      await tx.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id })) });
      await this.audit.log(
        {
          tenantId,
          actorUserId: actor.userId,
          action: 'user.roles_assigned',
          entityType: 'User',
          entityId: id,
          before: { roleCodes: target.userRoles.map((ur) => ur.role.code) },
          after: { roleCodes: roles.map((r) => r.code) },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
      return tx.user.findUniqueOrThrow({ where: { id }, select: PUBLIC_USER_SELECT });
    });
    return shapeUser(updated);
  }

  async resetPassword(tenantId: string, id: string, newPassword: string, actor: AuthUser, meta: Meta) {
    this.passwords.assertPolicy(newPassword);
    const target = await this.prisma.user.findFirst({ where: { id, tenantId, deletedAt: null }, select: { id: true, email: true } });
    if (!target) throw new NotFoundException('User not found');
    const passwordHash = await this.passwords.hash(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { passwordHash, passwordChangedAt: new Date(), failedLoginAttempts: 0, lockedUntil: null } });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log(
        {
          tenantId,
          actorUserId: actor.userId,
          action: 'user.password_reset',
          entityType: 'User',
          entityId: id,
          after: { email: target.email },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });
    return { success: true };
  }

  // ── Roles ────────────────────────────────────────────────────────────────
  async listRoles(tenantId: string) {
    const roles = await this.prisma.role.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
      include: {
        rolePermissions: { include: { permission: { select: { id: true, code: true, module: true, name: true } } } },
        _count: { select: { userRoles: true } },
      },
    });
    return roles.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      isSystem: r.isSystem,
      userCount: r._count.userRoles,
      permissions: r.rolePermissions.map((rp) => rp.permission),
      permissionCodes: r.rolePermissions.map((rp) => rp.permission.code).sort(),
    }));
  }

  async updateRolePermissions(tenantId: string, roleId: string, dto: UpdateRolePermissionsDto, actor: AuthUser, meta: Meta) {
    const role = await this.prisma.role.findFirst({ where: { id: roleId, tenantId } });
    if (!role) throw new NotFoundException('Role not found');
    if (role.code === OWNER_ROLE_CODE) throw new BadRequestException('Business Owner permissions are fixed');

    const wanted = [...new Set(dto.permissionCodes)];
    const invalid = wanted.filter((c) => !TENANT_PERMISSION_CODES.includes(c));
    if (invalid.length) throw new BadRequestException(`Unknown or non-tenant permission(s): ${invalid.join(', ')}`);

    const permissions = await this.prisma.permission.findMany({ where: { code: { in: wanted } } });
    const before = await this.prisma.rolePermission.findMany({ where: { roleId }, include: { permission: true } });

    await this.prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId } });
      if (permissions.length) {
        await tx.rolePermission.createMany({ data: permissions.map((p) => ({ roleId, permissionId: p.id })) });
      }
      await this.audit.log(
        {
          tenantId,
          actorUserId: actor.userId,
          action: 'role.permissions_updated',
          entityType: 'Role',
          entityId: roleId,
          before: { permissionCodes: before.map((b) => b.permission.code).sort() },
          after: { permissionCodes: wanted.sort() },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });
    const roles = await this.listRoles(tenantId);
    return roles.find((r) => r.id === roleId);
  }
}

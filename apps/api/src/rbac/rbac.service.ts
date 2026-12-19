import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ALL_PERMISSIONS, TENANT_PERMISSION_CODES, TENANT_ROLE_TEMPLATES } from './rbac.constants';

type Tx = Prisma.TransactionClient | PrismaService;

@Injectable()
export class RbacService {
  constructor(private readonly prisma: PrismaService) {}

  /** Idempotently upsert the global permission catalog. */
  async syncPermissionCatalog(): Promise<void> {
    for (const perm of ALL_PERMISSIONS) {
      await this.prisma.permission.upsert({
        where: { code: perm.code },
        create: { code: perm.code, module: perm.module, name: perm.name, description: perm.description },
        update: { module: perm.module, name: perm.name, description: perm.description },
      });
    }
  }

  /** Copy the default tenant role templates into a newly created tenant. */
  async seedTenantRoles(tx: Tx, tenantId: string): Promise<void> {
    const permissions = await tx.permission.findMany({ where: { code: { in: TENANT_PERMISSION_CODES } } });
    const byCode = new Map(permissions.map((p) => [p.code, p.id]));

    for (const template of TENANT_ROLE_TEMPLATES) {
      const codes = template.permissions === 'ALL' ? TENANT_PERMISSION_CODES : template.permissions;
      const role = await tx.role.create({
        data: { tenantId, scope: 'TENANT', code: template.code, name: template.name, description: template.description, isSystem: true },
      });
      const links = codes
        .map((code) => byCode.get(code))
        .filter((id): id is string => Boolean(id))
        .map((permissionId) => ({ roleId: role.id, permissionId }));
      if (links.length) await tx.rolePermission.createMany({ data: links, skipDuplicates: true });
    }
  }

  async getEffectivePermissions(userId: string): Promise<{ roles: string[]; permissions: string[] }> {
    const userRoles = await this.prisma.userRole.findMany({
      where: { userId },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    });
    const roles = userRoles.map((ur) => ur.role.code);
    const set = new Set<string>();
    for (const ur of userRoles) {
      for (const rp of ur.role.rolePermissions) set.add(rp.permission.code);
    }
    return { roles, permissions: [...set].sort() };
  }
}

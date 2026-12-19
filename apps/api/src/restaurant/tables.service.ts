import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ACTIVE_ORDER_STATUSES } from './orders/order-state';
import { CreateTableDto, CreateWaiterAssignmentDto, UpdateTableDto } from './dto/service.dto';

interface Meta {
  ipAddress?: string;
  userAgent?: string;
}

@Injectable()
export class TablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async list(tenantId: string, branchId?: string) {
    return this.prisma.diningTable.findMany({
      where: { tenantId, deletedAt: null, ...(branchId ? { branchId } : {}) },
      orderBy: [{ zone: 'asc' }, { name: 'asc' }],
      include: {
        branch: { select: { id: true, name: true } },
        qrCodes: {
          where: { isActive: true, revokedAt: null },
          orderBy: { createdAt: 'desc' },
          select: { id: true, token: true, label: true, isActive: true, revokedAt: true, expiresAt: true, createdAt: true },
        },
        waiterAssignments: {
          where: { isActive: true },
          include: { waiter: { select: { id: true, firstName: true, lastName: true, email: true } } },
        },
        orders: {
          where: { status: { in: ACTIVE_ORDER_STATUSES } },
          orderBy: { createdAt: 'desc' },
          select: { id: true, orderNumber: true, status: true, totalMinor: true, currency: true, guestCount: true, createdAt: true },
        },
      },
    });
  }

  async create(tenantId: string, dto: CreateTableDto, actorId: string, meta: Meta) {
    const branch = await this.prisma.branch.findFirst({ where: { id: dto.branchId, tenantId, deletedAt: null } });
    if (!branch) throw new NotFoundException('Branch not found');
    if (dto.outletId) {
      const outlet = await this.prisma.outlet.findFirst({ where: { id: dto.outletId, tenantId } });
      if (!outlet) throw new BadRequestException('Outlet not found');
    }
    try {
      const table = await this.prisma.diningTable.create({
        data: {
          tenantId,
          branchId: dto.branchId,
          outletId: dto.outletId ?? null,
          name: dto.name.trim(),
          code: dto.code.trim(),
          capacity: dto.capacity ?? 4,
          zone: dto.zone?.trim() || null,
        },
      });
      await this.audit.log({ tenantId, actorUserId: actorId, action: 'table.created', entityType: 'DiningTable', entityId: table.id, after: { name: table.name, code: table.code, branchId: table.branchId }, ...meta });
      return table;
    } catch (err) {
      this.rethrowUnique(err, dto.code);
      throw err;
    }
  }

  async update(tenantId: string, id: string, dto: UpdateTableDto, actorId: string, meta: Meta) {
    const existing = await this.prisma.diningTable.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Table not found');
    try {
      const table = await this.prisma.diningTable.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          code: dto.code?.trim(),
          capacity: dto.capacity,
          zone: dto.zone === undefined ? undefined : dto.zone.trim() || null,
          isActive: dto.isActive,
        },
      });
      await this.audit.log({ tenantId, actorUserId: actorId, action: 'table.updated', entityType: 'DiningTable', entityId: id, before: { name: existing.name, code: existing.code, capacity: existing.capacity, isActive: existing.isActive }, after: { name: table.name, code: table.code, capacity: table.capacity, isActive: table.isActive }, ...meta });
      return table;
    } catch (err) {
      this.rethrowUnique(err, dto.code ?? existing.code);
      throw err;
    }
  }

  async remove(tenantId: string, id: string, actorId: string, meta: Meta) {
    const existing = await this.prisma.diningTable.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Table not found');
    const activeOrders = await this.prisma.order.count({ where: { tenantId, tableId: id, status: { in: ACTIVE_ORDER_STATUSES } } });
    if (activeOrders > 0) throw new ConflictException('This table has active orders and cannot be removed');
    await this.prisma.$transaction(async (tx) => {
      await tx.qRCode.updateMany({ where: { tenantId, tableId: id, isActive: true }, data: { isActive: false, revokedAt: new Date() } });
      await tx.waiterAssignment.updateMany({ where: { tenantId, tableId: id, isActive: true }, data: { isActive: false, endedAt: new Date() } });
      await tx.diningTable.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'table.deleted', entityType: 'DiningTable', entityId: id, before: { name: existing.name, code: existing.code }, ...meta });
    return { success: true };
  }

  async setStatus(tenantId: string, id: string, status: string, actorId: string, meta: Meta) {
    const existing = await this.prisma.diningTable.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!existing) throw new NotFoundException('Table not found');
    if (status === 'AVAILABLE' || status === 'OUT_OF_SERVICE') {
      const activeOrders = await this.prisma.order.count({ where: { tenantId, tableId: id, status: { in: ACTIVE_ORDER_STATUSES } } });
      if (activeOrders > 0) throw new ConflictException('Table has active orders — complete or cancel them first');
    }
    const table = await this.prisma.diningTable.update({ where: { id }, data: { status: status as never } });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'table.status_changed', entityType: 'DiningTable', entityId: id, before: { status: existing.status }, after: { status: table.status }, ...meta });
    this.realtime.emitToTenant(tenantId, 'table.status_changed', { id: table.id, branchId: table.branchId, status: table.status, updatedAt: table.updatedAt });
    return table;
  }

  // ── Waiter assignments ───────────────────────────────────────────────────
  async listAssignments(tenantId: string, branchId?: string, activeOnly = true) {
    return this.prisma.waiterAssignment.findMany({
      where: { tenantId, ...(branchId ? { branchId } : {}), ...(activeOnly ? { isActive: true } : {}) },
      orderBy: { assignedAt: 'desc' },
      include: {
        waiter: { select: { id: true, firstName: true, lastName: true, email: true } },
        table: { select: { id: true, name: true, code: true, status: true } },
        order: { select: { id: true, orderNumber: true, status: true, totalMinor: true, currency: true } },
      },
    });
  }

  async assignWaiter(tenantId: string, dto: CreateWaiterAssignmentDto, actorId: string, meta: Meta) {
    if (!dto.tableId && !dto.orderId) throw new BadRequestException('Provide a tableId or an orderId');
    const branch = await this.prisma.branch.findFirst({ where: { id: dto.branchId, tenantId, deletedAt: null } });
    if (!branch) throw new NotFoundException('Branch not found');
    const waiter = await this.prisma.user.findFirst({ where: { id: dto.waiterId, tenantId, deletedAt: null, status: 'ACTIVE' } });
    if (!waiter) throw new BadRequestException('Waiter not found or not active');
    if (dto.tableId) {
      const table = await this.prisma.diningTable.findFirst({ where: { id: dto.tableId, tenantId, deletedAt: null } });
      if (!table) throw new NotFoundException('Table not found');
      if (table.branchId !== dto.branchId) throw new BadRequestException('Table belongs to another branch');
    }
    if (dto.orderId) {
      const order = await this.prisma.order.findFirst({ where: { id: dto.orderId, tenantId } });
      if (!order) throw new NotFoundException('Order not found');
      if (order.branchId !== dto.branchId) throw new BadRequestException('Order belongs to another branch');
    }
    const now = new Date();
    const assignment = await this.prisma.$transaction(async (tx) => {
      if (dto.tableId) {
        await tx.waiterAssignment.updateMany({ where: { tenantId, tableId: dto.tableId, isActive: true }, data: { isActive: false, endedAt: now } });
      }
      return tx.waiterAssignment.create({
        data: { tenantId, branchId: dto.branchId, waiterId: dto.waiterId, tableId: dto.tableId ?? null, orderId: dto.orderId ?? null, assignedById: actorId },
        include: { waiter: { select: { id: true, firstName: true, lastName: true, email: true } }, table: { select: { id: true, name: true, code: true } } },
      });
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'waiter.assigned', entityType: 'WaiterAssignment', entityId: assignment.id, after: { waiterId: dto.waiterId, tableId: dto.tableId ?? null, orderId: dto.orderId ?? null }, ...meta });
    this.realtime.emitToTenant(tenantId, 'waiter.assignment_changed', { id: assignment.id, tableId: assignment.tableId, orderId: assignment.orderId, waiterId: assignment.waiterId, branchId: assignment.branchId, isActive: true });
    return assignment;
  }

  async endAssignment(tenantId: string, id: string, actorId: string, meta: Meta) {
    const existing = await this.prisma.waiterAssignment.findFirst({ where: { id, tenantId, isActive: true } });
    if (!existing) throw new NotFoundException('Active assignment not found');
    const assignment = await this.prisma.waiterAssignment.update({ where: { id }, data: { isActive: false, endedAt: new Date() } });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'waiter.assignment_ended', entityType: 'WaiterAssignment', entityId: id, before: { waiterId: existing.waiterId, tableId: existing.tableId, orderId: existing.orderId }, ...meta });
    this.realtime.emitToTenant(tenantId, 'waiter.assignment_changed', { id: assignment.id, tableId: assignment.tableId, orderId: assignment.orderId, waiterId: assignment.waiterId, branchId: assignment.branchId, isActive: false });
    return assignment;
  }

  private rethrowUnique(err: unknown, code: string): void {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ConflictException(`A table with code "${code}" already exists in this branch`);
    }
  }
}

import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { KitchenPriority, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { CreateStationDto, UpdateStationDto } from './dto/service.dto';
import { ListTicketsQueryDto } from './dto/order.dto';
import { assertTicketTransition } from './orders/order-state';
import { OrdersService } from './orders.service';

interface Meta {
  ipAddress?: string;
  userAgent?: string;
}

const ACTIVE_TICKET_STATUSES = ['QUEUED', 'PREPARING', 'READY'] as const;

const TICKET_INCLUDE = {
  station: { select: { id: true, name: true, code: true } },
  order: {
    select: {
      id: true,
      orderNumber: true,
      type: true,
      source: true,
      status: true,
      tableId: true,
      guestName: true,
      guestCount: true,
      notes: true,
      createdAt: true,
      table: { select: { id: true, name: true, code: true } },
      waiter: { select: { id: true, firstName: true, lastName: true } },
    },
  },
  items: { orderBy: { createdAt: 'asc' as const } },
} as const;

@Injectable()
export class KitchenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly orders: OrdersService,
  ) {}

  // ── Stations ─────────────────────────────────────────────────────────────
  async listStations(tenantId: string, branchId?: string) {
    return this.prisma.kitchenStation.findMany({
      where: { tenantId, ...(branchId ? { branchId } : {}) },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      include: {
        branch: { select: { id: true, name: true } },
        _count: { select: { kitchenTickets: { where: { status: { in: [...ACTIVE_TICKET_STATUSES] } } } } },
      },
    });
  }

  async createStation(tenantId: string, dto: CreateStationDto, actorId: string, meta: Meta) {
    const branch = await this.prisma.branch.findFirst({ where: { id: dto.branchId, tenantId, deletedAt: null } });
    if (!branch) throw new NotFoundException('Branch not found');
    try {
      const station = await this.prisma.kitchenStation.create({
        data: { tenantId, branchId: dto.branchId, name: dto.name.trim(), code: dto.code.trim().toUpperCase() },
      });
      await this.audit.log({ tenantId, actorUserId: actorId, action: 'kitchen.station_created', entityType: 'KitchenStation', entityId: station.id, after: { name: station.name, code: station.code, branchId: station.branchId }, ...meta });
      return station;
    } catch (err) {
      this.rethrowUnique(err, dto.code);
      throw err;
    }
  }

  async updateStation(tenantId: string, id: string, dto: UpdateStationDto, actorId: string, meta: Meta) {
    const existing = await this.prisma.kitchenStation.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Kitchen station not found');
    const station = await this.prisma.kitchenStation.update({
      where: { id },
      data: { name: dto.name?.trim(), isActive: dto.isActive },
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'kitchen.station_updated', entityType: 'KitchenStation', entityId: id, before: { name: existing.name, isActive: existing.isActive }, after: { name: station.name, isActive: station.isActive }, ...meta });
    return station;
  }

  async deleteStation(tenantId: string, id: string, actorId: string, meta: Meta) {
    const existing = await this.prisma.kitchenStation.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Kitchen station not found');
    const tickets = await this.prisma.kitchenTicket.count({ where: { tenantId, stationId: id } });
    if (tickets > 0) throw new ConflictException('This station has ticket history — deactivate it instead of deleting');
    const categories = await this.prisma.menuCategory.count({ where: { tenantId, stationId: id } });
    if (categories > 0) throw new ConflictException('This station is used by menu categories — reassign them first');
    try {
      await this.prisma.kitchenStation.delete({ where: { id } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        throw new ConflictException('This station is referenced by other records — deactivate it instead of deleting');
      }
      throw err;
    }
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'kitchen.station_deleted', entityType: 'KitchenStation', entityId: id, before: { name: existing.name, code: existing.code }, ...meta });
    return { success: true };
  }

  // ── Tickets ──────────────────────────────────────────────────────────────
  async listTickets(tenantId: string, query: ListTicketsQueryDto) {
    const where: Prisma.KitchenTicketWhereInput = { tenantId };
    if (query.branchId) where.branchId = query.branchId;
    if (query.stationId) where.stationId = query.stationId;
    if (query.status) {
      const statuses = query.status.split(',').filter((s): s is (typeof ACTIVE_TICKET_STATUSES)[number] | 'COMPLETED' | 'CANCELLED' => ['QUEUED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELLED'].includes(s));
      if (!statuses.length) throw new BadRequestException('No valid ticket status in filter');
      where.status = { in: statuses };
    } else {
      where.status = { in: [...ACTIVE_TICKET_STATUSES] };
    }
    return this.prisma.kitchenTicket.findMany({
      where,
      orderBy: [{ priority: 'desc' }, { dueAt: 'asc' }, { createdAt: 'asc' }],
      take: 300,
      include: TICKET_INCLUDE,
    });
  }

  async getTicket(tenantId: string, id: string) {
    const ticket = await this.prisma.kitchenTicket.findFirst({ where: { id, tenantId }, include: TICKET_INCLUDE });
    if (!ticket) throw new NotFoundException('Kitchen ticket not found');
    return ticket;
  }

  async updateTicketStatus(tenantId: string, ticketId: string, status: 'QUEUED' | 'PREPARING' | 'READY' | 'COMPLETED', user: AuthUser, meta: Meta) {
    if (status === 'QUEUED') throw new BadRequestException('Tickets cannot be moved back to QUEUED');
    const existing = await this.prisma.kitchenTicket.findFirst({ where: { id: ticketId, tenantId }, include: { items: true } });
    if (!existing) throw new NotFoundException('Kitchen ticket not found');
    assertTicketTransition(existing.status, status);

    const orderBefore = await this.prisma.order.findFirstOrThrow({
      where: { id: existing.orderId, tenantId },
      select: { id: true, orderNumber: true, status: true, type: true, source: true, branchId: true, tableId: true, totalMinor: true, currency: true },
    });

    const now = new Date();
    let orderAdvanced: 'PREPARING' | 'READY' | null = null;
    const orderItemIds = existing.items.map((i) => i.orderItemId).filter((id): id is string => Boolean(id));

    await this.prisma.$transaction(async (tx) => {
      const ticketData: Prisma.KitchenTicketUpdateInput = { status };
      if (status === 'PREPARING') ticketData.startedAt = now;
      if (status === 'READY') ticketData.readyAt = now;
      if (status === 'COMPLETED') ticketData.completedAt = now;
      await tx.kitchenTicket.update({ where: { id: ticketId }, data: ticketData });

      if (status === 'PREPARING') {
        await tx.kitchenTicketItem.updateMany({ where: { tenantId, ticketId, status: 'PENDING' }, data: { status: 'PREPARING', startedAt: now } });
        if (orderItemIds.length) await tx.orderItem.updateMany({ where: { tenantId, id: { in: orderItemIds }, status: 'PENDING' }, data: { status: 'PREPARING' } });
      }
      if (status === 'READY') {
        await tx.kitchenTicketItem.updateMany({ where: { tenantId, ticketId, status: { in: ['PENDING', 'PREPARING'] } }, data: { status: 'READY', readyAt: now } });
        if (orderItemIds.length) await tx.orderItem.updateMany({ where: { tenantId, id: { in: orderItemIds }, status: { in: ['PENDING', 'PREPARING'] } }, data: { status: 'READY' } });
      }
      if (status === 'COMPLETED') {
        await tx.kitchenTicketItem.updateMany({ where: { tenantId, ticketId, status: { in: ['PENDING', 'PREPARING'] } }, data: { status: 'READY', readyAt: now } });
      }

      if (status === 'PREPARING' && orderBefore.status === 'CONFIRMED') {
        await tx.order.update({ where: { id: orderBefore.id }, data: { status: 'PREPARING', preparingAt: now } });
        await tx.orderStatusHistory.create({
          data: { tenantId, orderId: orderBefore.id, fromStatus: 'CONFIRMED', toStatus: 'PREPARING', changedById: user.userId, changedByType: 'USER', note: `Kitchen started ticket ${existing.ticketNumber}` },
        });
        orderAdvanced = 'PREPARING';
      }

      if (status === 'READY' && (orderBefore.status === 'PREPARING' || orderBefore.status === 'CONFIRMED')) {
        const remaining = await tx.kitchenTicket.count({ where: { tenantId, orderId: existing.orderId, id: { not: ticketId }, status: { notIn: ['READY', 'COMPLETED', 'CANCELLED'] } } });
        if (remaining === 0) {
          await tx.order.update({ where: { id: orderBefore.id }, data: { status: 'READY', readyAt: now } });
          await tx.orderStatusHistory.create({
            data: { tenantId, orderId: orderBefore.id, fromStatus: orderBefore.status, toStatus: 'READY', changedById: user.userId, changedByType: 'USER', note: 'All kitchen tickets are ready' },
          });
          orderAdvanced = 'READY';
        }
      }

      await this.audit.log(
        { tenantId, actorUserId: user.userId, action: 'kitchen.ticket_status_changed', entityType: 'KitchenTicket', entityId: ticketId, before: { status: existing.status }, after: { status }, ...meta },
        tx,
      );
    });

    this.realtime.emitToTenant(tenantId, 'kitchen.ticket.updated', {
      ticketId,
      orderId: existing.orderId,
      stationId: existing.stationId,
      branchId: existing.branchId,
      status,
      updatedAt: now.toISOString(),
    });
    if (orderAdvanced) {
      await this.orders.emitOrderEvent(tenantId, orderAdvanced, {
        ...orderBefore,
        status: orderAdvanced,
        updatedAt: now,
      });
    }
    return this.getTicket(tenantId, ticketId);
  }

  async updateTicketPriority(tenantId: string, ticketId: string, priority: KitchenPriority, user: AuthUser, meta: Meta) {
    const existing = await this.prisma.kitchenTicket.findFirst({ where: { id: ticketId, tenantId } });
    if (!existing) throw new NotFoundException('Kitchen ticket not found');
    if (existing.status === 'COMPLETED' || existing.status === 'CANCELLED') throw new ConflictException('Closed tickets cannot be reprioritised');
    const now = new Date();
    await this.prisma.kitchenTicket.update({ where: { id: ticketId }, data: { priority } });
    await this.audit.log({ tenantId, actorUserId: user.userId, action: 'kitchen.ticket_priority_changed', entityType: 'KitchenTicket', entityId: ticketId, before: { priority: existing.priority }, after: { priority }, ...meta });
    this.realtime.emitToTenant(tenantId, 'kitchen.ticket.updated', {
      ticketId,
      orderId: existing.orderId,
      stationId: existing.stationId,
      branchId: existing.branchId,
      status: existing.status,
      priority,
      updatedAt: now.toISOString(),
    });
    return this.getTicket(tenantId, ticketId);
  }

  private rethrowUnique(err: unknown, code: string): void {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ConflictException(`A kitchen station with code "${code.toUpperCase()}" already exists in this branch`);
    }
  }
}

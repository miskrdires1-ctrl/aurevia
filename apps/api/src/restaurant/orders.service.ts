import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { calculateTotalsDetailed } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { CreateOrderDto, ListOrdersQueryDto, UpdateOrderStatusDto } from './dto/order.dto';
import { MenuItemForPricing, modifiersText, PricedLineInput, priceLines } from './orders/pricing';
import { ACTIVE_ORDER_STATUSES, assertOrderTransition } from './orders/order-state';

interface Meta {
  ipAddress?: string;
  userAgent?: string;
}

export interface NewOrderInput {
  tenantId: string;
  branchId: string;
  tableId: string | null;
  roomId: string | null;
  type: 'DINE_IN' | 'ROOM_SERVICE' | 'TAKEAWAY';
  source: 'GUEST_QR' | 'WAITER' | 'POS' | 'ROOM_SERVICE' | 'RECEPTION';
  confirmImmediately: boolean;
  guestName: string | null;
  guestCount: number | null;
  notes: string | null;
  waiterId: string | null;
  createdById: string | null;
  qrCodeId: string | null;
  idempotencyKey: string | null;
  lines: PricedLineInput[];
}

const ORDER_DETAIL_INCLUDE = {
  table: { select: { id: true, name: true, code: true, status: true } },
  branch: { select: { id: true, name: true } },
  waiter: { select: { id: true, firstName: true, lastName: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  items: { orderBy: { createdAt: 'asc' as const } },
  statusHistory: { orderBy: { createdAt: 'desc' as const } },
  kitchenTickets: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      station: { select: { id: true, name: true, code: true } },
      items: { orderBy: { createdAt: 'asc' as const } },
    },
  },
  waiterAssignments: { where: { isActive: true }, include: { waiter: { select: { id: true, firstName: true, lastName: true } } } },
} as const;

const ORDER_LIST_INCLUDE = {
  table: { select: { id: true, name: true, code: true } },
  waiter: { select: { id: true, firstName: true, lastName: true } },
  _count: { select: { items: true } },
} as const;

type Tx = Prisma.TransactionClient;

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  // ── Queries ──────────────────────────────────────────────────────────────
  async list(tenantId: string, query: ListOrdersQueryDto) {
    const where: Prisma.OrderWhereInput = { tenantId };
    if (query.branchId) where.branchId = query.branchId;
    if (query.tableId) where.tableId = query.tableId;
    if (query.status) {
      const statuses = query.status.split(',').filter((s): s is (typeof ACTIVE_ORDER_STATUSES)[number] => (ACTIVE_ORDER_STATUSES as string[]).concat(['COMPLETED', 'CANCELLED']).includes(s));
      if (!statuses.length) throw new BadRequestException('No valid order status in filter');
      where.status = { in: statuses };
    } else if (query.active === 'true') {
      where.status = { in: ACTIVE_ORDER_STATUSES };
    }
    if (query.search?.trim()) {
      const q = query.search.trim();
      where.OR = [{ orderNumber: { contains: q, mode: 'insensitive' } }, { guestName: { contains: q, mode: 'insensitive' } }];
    }
    if (query.from || query.to) {
      const createdAt: Prisma.DateTimeFilter = {};
      if (query.from) {
        const from = new Date(query.from);
        if (Number.isNaN(from.getTime())) throw new BadRequestException('from is not a valid date');
        createdAt.gte = from;
      }
      if (query.to) {
        const to = new Date(query.to);
        if (Number.isNaN(to.getTime())) throw new BadRequestException('to is not a valid date');
        createdAt.lte = to;
      }
      where.createdAt = createdAt;
    }
    const [total, rows] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
        include: ORDER_LIST_INCLUDE,
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, rows };
  }

  async get(tenantId: string, id: string) {
    const order = await this.prisma.order.findFirst({ where: { id, tenantId }, include: ORDER_DETAIL_INCLUDE });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  // ── Staff order creation (waiter / reception) ────────────────────────────
  async createStaffOrder(tenantId: string, dto: CreateOrderDto, user: AuthUser, meta: Meta) {
    const branch = await this.prisma.branch.findFirst({ where: { id: dto.branchId, tenantId, deletedAt: null } });
    if (!branch) throw new NotFoundException('Branch not found');
    if (dto.tableId) {
      const table = await this.prisma.diningTable.findFirst({ where: { id: dto.tableId, tenantId, deletedAt: null } });
      if (!table) throw new NotFoundException('Table not found');
      if (table.branchId !== dto.branchId) throw new BadRequestException('Table belongs to another branch');
      if (!table.isActive) throw new BadRequestException('Table is not active');
    }
    let waiterId: string | null = dto.waiterId ?? user.userId;
    if (dto.waiterId) {
      const waiter = await this.prisma.user.findFirst({ where: { id: dto.waiterId, tenantId, deletedAt: null, status: 'ACTIVE' } });
      if (!waiter) throw new BadRequestException('Waiter not found or not active');
      waiterId = waiter.id;
    }
    const type = dto.type ?? (dto.tableId ? 'DINE_IN' : 'TAKEAWAY');
    if (type === 'DINE_IN' && !dto.tableId) throw new BadRequestException('DINE_IN orders require a tableId');

    const { order, created } = await this.createOrder({
      tenantId,
      branchId: dto.branchId,
      tableId: dto.tableId ?? null,
      roomId: null,
      type,
      source: 'WAITER',
      confirmImmediately: true,
      guestName: null,
      guestCount: dto.guestCount ?? null,
      notes: dto.notes?.trim() || null,
      waiterId,
      createdById: user.userId,
      qrCodeId: null,
      idempotencyKey: dto.idempotencyKey?.trim() || null,
      lines: dto.items,
    });
    if (created) {
      await this.audit.log({ tenantId, actorUserId: user.userId, action: 'order.created', entityType: 'Order', entityId: order.id, after: { orderNumber: order.orderNumber, status: order.status, totalMinor: order.totalMinor, source: order.source }, ...meta });
    }
    return order;
  }

  /**
   * Shared, atomic order creation used by staff and guest flows.
   * Prices are always resolved server-side; the caller only chooses items.
   */
  async createOrder(input: NewOrderInput): Promise<{ order: Awaited<ReturnType<OrdersService['get']>>; created: boolean }> {
    const result = await this.prisma.$transaction(async (tx) => {
      if (input.idempotencyKey) {
        const existing = await tx.order.findFirst({ where: { tenantId: input.tenantId, idempotencyKey: input.idempotencyKey } });
        if (existing) return { orderId: existing.id, created: false, notify: null as null | { event: string; payload: Record<string, unknown> } };
      }

      // Serialise order numbering per tenant for the duration of this transaction.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`order-seq:${input.tenantId}`}))`;
      const last = await tx.order.findFirst({ where: { tenantId: input.tenantId }, orderBy: { sequenceNo: 'desc' }, select: { sequenceNo: true } });
      const sequenceNo = (last?.sequenceNo ?? 0) + 1;
      const orderNumber = `ORD-${String(sequenceNo).padStart(6, '0')}`;

      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: input.tenantId }, select: { taxRateBps: true, serviceChargeBps: true, currency: true } });

      const itemIds = [...new Set(input.lines.map((l) => l.menuItemId))];
      const items = await tx.menuItem.findMany({
        where: { id: { in: itemIds }, tenantId: input.tenantId },
        select: {
          id: true,
          name: true,
          sku: true,
          basePriceMinor: true,
          taxRateBps: true,
          prepMinutes: true,
          isActive: true,
          isAvailable: true,
          deletedAt: true,
          category: { select: { id: true, name: true, stationId: true } },
          variants: { select: { id: true, name: true, priceMinor: true, priceDeltaMinor: true, isDefault: true, isActive: true, sortOrder: true } },
          modifierGroups: {
            orderBy: { sortOrder: 'asc' },
            select: {
              sortOrder: true,
              group: {
                select: {
                  id: true,
                  name: true,
                  selectionType: true,
                  isRequired: true,
                  minSelections: true,
                  maxSelections: true,
                  isActive: true,
                  modifiers: { orderBy: { sortOrder: 'asc' }, select: { id: true, name: true, priceDeltaMinor: true, isDefault: true, isActive: true, sortOrder: true } },
                },
              },
            },
          },
        },
      });
      const itemsById = new Map<string, MenuItemForPricing>(items.map((i) => [i.id, i as MenuItemForPricing]));
      const priced = priceLines(input.lines, itemsById, tenant.taxRateBps);

      const { totals, lineTaxes } = calculateTotalsDetailed(
        priced.map((p) => ({ unitPriceMinor: p.unitPriceMinor + p.modifiersTotalMinor, quantity: p.quantity, taxRateBps: p.taxRateBps })),
        { serviceChargeBps: tenant.serviceChargeBps, fallbackTaxRateBps: tenant.taxRateBps },
      );

      const status = input.confirmImmediately ? 'CONFIRMED' : 'PENDING';
      const now = new Date();
      const order = await tx.order.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          sequenceNo,
          orderNumber,
          type: input.type,
          source: input.source,
          status,
          tableId: input.tableId,
          roomId: input.roomId,
          guestName: input.guestName,
          guestCount: input.guestCount,
          waiterId: input.waiterId,
          createdById: input.createdById,
          qrCodeId: input.qrCodeId,
          notes: input.notes,
          currency: tenant.currency,
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          serviceChargeMinor: totals.serviceChargeMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          idempotencyKey: input.idempotencyKey,
          confirmedAt: input.confirmImmediately ? now : null,
          items: {
            create: priced.map((p, idx) => ({
              tenantId: input.tenantId,
              menuItemId: p.menuItemId,
              nameSnapshot: p.nameSnapshot,
              skuSnapshot: p.skuSnapshot,
              variantNameSnapshot: p.variantNameSnapshot,
              unitPriceMinor: p.unitPriceMinor,
              quantity: p.quantity,
              modifiersSnapshot: p.modifiersSnapshot as unknown as Prisma.InputJsonValue,
              modifiersTotalMinor: p.modifiersTotalMinor,
              lineSubtotalMinor: p.lineSubtotalMinor,
              taxRateBps: p.taxRateBps,
              taxMinor: lineTaxes[idx] ?? 0,
              lineTotalMinor: p.lineSubtotalMinor + (lineTaxes[idx] ?? 0),
              specialInstructions: p.specialInstructions,
              stationId: p.stationId,
              prepMinutes: p.prepMinutes,
              status: 'PENDING',
            })),
          },
        },
        include: { items: { orderBy: { createdAt: 'asc' } } },
      });

      if (input.confirmImmediately) {
        await this.confirmSideEffects(tx, {
          tenantId: input.tenantId,
          orderId: order.id,
          orderNumber: order.orderNumber,
          sequenceNo,
          branchId: input.branchId,
          tableId: input.tableId,
          waiterId: input.waiterId,
          actorId: input.createdById,
          notes: input.notes,
          items: order.items,
        });
      }

      await tx.orderStatusHistory.create({
        data: {
          tenantId: input.tenantId,
          orderId: order.id,
          fromStatus: null,
          toStatus: status,
          changedById: input.createdById,
          changedByType: input.source === 'GUEST_QR' ? 'GUEST' : 'USER',
          note: input.confirmImmediately ? 'Order placed and confirmed' : 'Order placed by guest',
        },
      });

      return {
        orderId: order.id,
        created: true,
        notify: {
          event: 'order.created',
          payload: {
            id: order.id,
            orderNumber: order.orderNumber,
            status: order.status,
            type: order.type,
            source: order.source,
            branchId: order.branchId,
            tableId: order.tableId,
            totalMinor: order.totalMinor,
            currency: order.currency,
            createdAt: order.createdAt.toISOString(),
          },
        },
      };
    });

    if (result.notify) {
      this.realtime.emitToTenant(input.tenantId, result.notify.event, result.notify.payload);
      if (input.confirmImmediately) this.realtime.emitToTenant(input.tenantId, 'order.confirmed', result.notify.payload);
    }
    const order = await this.get(input.tenantId, result.orderId);
    return { order, created: result.created };
  }

  /**
   * Side effects of confirming an order: route items to kitchen stations, open tickets, occupy the table
   * and make sure an assigned waiter exists. Must run inside the surrounding transaction.
   */
  async confirmSideEffects(
    tx: Tx,
    ctx: {
      tenantId: string;
      orderId: string;
      orderNumber: string;
      sequenceNo: number;
      branchId: string;
      tableId: string | null;
      waiterId: string | null;
      actorId: string | null;
      notes: string | null;
      items: Array<{
        id: string;
        nameSnapshot: string;
        quantity: number;
        modifiersSnapshot: Prisma.JsonValue | null;
        specialInstructions: string | null;
        stationId: string | null;
        prepMinutes: number | null;
      }>;
    },
  ): Promise<number> {
    let stations = await tx.kitchenStation.findMany({ where: { tenantId: ctx.tenantId, branchId: ctx.branchId, isActive: true }, orderBy: { name: 'asc' } });
    if (!stations.length) {
      const created = await tx.kitchenStation.create({ data: { tenantId: ctx.tenantId, branchId: ctx.branchId, name: 'Main Kitchen', code: 'MAIN' } });
      stations = [created];
    }
    const defaultStation = stations.find((s) => s.code === 'MAIN') ?? stations[0];
    const stationIds = new Set(stations.map((s) => s.id));

    const groups = new Map<string, typeof ctx.items>();
    for (const item of ctx.items) {
      const stationId = item.stationId && stationIds.has(item.stationId) ? item.stationId : defaultStation.id;
      if (stationId !== item.stationId) await tx.orderItem.update({ where: { id: item.id }, data: { stationId } });
      const list = groups.get(stationId) ?? [];
      list.push(item);
      groups.set(stationId, list);
    }

    const now = new Date();
    for (const [stationId, groupItems] of groups) {
      const station = stations.find((s) => s.id === stationId)!;
      const prepMinutes = Math.max(1, ...groupItems.map((i) => i.prepMinutes ?? 15));
      await tx.kitchenTicket.create({
        data: {
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          orderId: ctx.orderId,
          stationId,
          ticketNumber: `${station.code}-${String(ctx.sequenceNo).padStart(6, '0')}`,
          status: 'QUEUED',
          priority: 'NORMAL',
          notes: ctx.notes,
          dueAt: new Date(now.getTime() + prepMinutes * 60_000),
          items: {
            create: groupItems.map((i) => ({
              tenantId: ctx.tenantId,
              orderItemId: i.id,
              nameSnapshot: i.nameSnapshot,
              quantity: i.quantity,
              modifiersText: modifiersText(i.modifiersSnapshot),
              specialInstructions: i.specialInstructions,
              status: 'PENDING' as const,
            })),
          },
        },
      });
    }

    if (ctx.tableId) {
      await tx.diningTable.updateMany({ where: { id: ctx.tableId, tenantId: ctx.tenantId, status: 'AVAILABLE' }, data: { status: 'OCCUPIED' } });
      const active = await tx.waiterAssignment.findFirst({ where: { tenantId: ctx.tenantId, tableId: ctx.tableId, isActive: true } });
      if (!active && ctx.waiterId) {
        await tx.waiterAssignment.create({
          data: { tenantId: ctx.tenantId, branchId: ctx.branchId, tableId: ctx.tableId, orderId: ctx.orderId, waiterId: ctx.waiterId, assignedById: ctx.actorId },
        });
      }
    }
    return groups.size;
  }

  // ── Status transitions ───────────────────────────────────────────────────
  async changeStatus(tenantId: string, id: string, dto: UpdateOrderStatusDto, user: AuthUser, meta: Meta) {
    const existing = await this.prisma.order.findFirst({ where: { id, tenantId }, include: { items: { orderBy: { createdAt: 'asc' } }, kitchenTickets: true } });
    if (!existing) throw new NotFoundException('Order not found');
    assertOrderTransition(existing.status, dto.status);

    const note = dto.note?.trim() || null;
    if (dto.status === 'CANCELLED') {
      if (!user.permissions.includes('orders:cancel')) throw new ForbiddenException('You do not have permission to cancel orders');
      if (!note) throw new BadRequestException('A cancellation reason is required');
      if (existing.paidMinor > 0) throw new ConflictException('This order has recorded payments — issue a refund instead of cancelling it');
    }

    const now = new Date();
    let tableFreed = false;

    await this.prisma.$transaction(async (tx) => {
      const timestamps: Prisma.OrderUpdateInput = {};
      if (dto.status === 'CONFIRMED') timestamps.confirmedAt = now;
      if (dto.status === 'PREPARING') timestamps.preparingAt = now;
      if (dto.status === 'READY') timestamps.readyAt = now;
      if (dto.status === 'SERVED') timestamps.servedAt = now;
      if (dto.status === 'COMPLETED') timestamps.completedAt = now;
      if (dto.status === 'CANCELLED') {
        timestamps.cancelledAt = now;
        timestamps.cancelReason = note;
      }

      await tx.order.update({ where: { id }, data: { status: dto.status, ...timestamps } });

      if (dto.status === 'CONFIRMED' && existing.kitchenTickets.length === 0) {
        await this.confirmSideEffects(tx, {
          tenantId,
          orderId: id,
          orderNumber: existing.orderNumber,
          sequenceNo: existing.sequenceNo,
          branchId: existing.branchId,
          tableId: existing.tableId,
          waiterId: existing.waiterId ?? user.userId,
          actorId: user.userId,
          notes: existing.notes,
          items: existing.items,
        });
      }

      if (dto.status === 'PREPARING') {
        await tx.kitchenTicket.updateMany({ where: { tenantId, orderId: id, status: 'QUEUED' }, data: { status: 'PREPARING', startedAt: now } });
        await tx.kitchenTicketItem.updateMany({ where: { tenantId, ticket: { orderId: id }, status: 'PENDING' }, data: { status: 'PREPARING', startedAt: now } });
        await tx.orderItem.updateMany({ where: { tenantId, orderId: id, status: 'PENDING' }, data: { status: 'PREPARING' } });
      }
      if (dto.status === 'READY') {
        await tx.kitchenTicket.updateMany({ where: { tenantId, orderId: id, status: { in: ['QUEUED', 'PREPARING'] } }, data: { status: 'READY', readyAt: now } });
        await tx.kitchenTicketItem.updateMany({ where: { tenantId, ticket: { orderId: id }, status: { in: ['PENDING', 'PREPARING'] } }, data: { status: 'READY', readyAt: now } });
        await tx.orderItem.updateMany({ where: { tenantId, orderId: id, status: { in: ['PENDING', 'PREPARING'] } }, data: { status: 'READY' } });
      }
      if (dto.status === 'SERVED') {
        await tx.orderItem.updateMany({ where: { tenantId, orderId: id, status: 'READY' }, data: { status: 'SERVED' } });
        await tx.kitchenTicket.updateMany({ where: { tenantId, orderId: id, status: { in: ['QUEUED', 'PREPARING', 'READY'] } }, data: { status: 'COMPLETED', completedAt: now } });
        await tx.kitchenTicketItem.updateMany({ where: { tenantId, ticket: { orderId: id }, status: { in: ['PENDING', 'PREPARING', 'READY'] } }, data: { status: 'SERVED' } });
      }
      if (dto.status === 'COMPLETED') {
        await tx.kitchenTicket.updateMany({ where: { tenantId, orderId: id, status: { in: ['QUEUED', 'PREPARING', 'READY'] } }, data: { status: 'COMPLETED', completedAt: now } });
        await tx.orderItem.updateMany({ where: { tenantId, orderId: id, status: { in: ['PENDING', 'PREPARING', 'READY'] } }, data: { status: 'SERVED' } });
        // Recognise the sale in the append-only ledger (referenceType+referenceId are unique per type).
        if (existing.totalMinor > 0) {
          await tx.financialTransaction.create({
            data: {
              tenantId,
              branchId: existing.branchId,
              type: 'SALE',
              direction: 'CREDIT',
              amountMinor: existing.totalMinor,
              currency: existing.currency,
              referenceType: 'order',
              referenceId: id,
              description: `Sale ${existing.orderNumber}`,
              occurredAt: now,
              createdById: user.userId,
            },
          });
        }
      }
      if (dto.status === 'CANCELLED') {
        await tx.kitchenTicket.updateMany({ where: { tenantId, orderId: id, status: { in: ['QUEUED', 'PREPARING', 'READY'] } }, data: { status: 'CANCELLED' } });
        await tx.orderItem.updateMany({ where: { tenantId, orderId: id, status: { not: 'CANCELLED' } }, data: { status: 'CANCELLED' } });
      }

      if (dto.status === 'COMPLETED' || dto.status === 'CANCELLED') {
        await tx.waiterAssignment.updateMany({ where: { tenantId, orderId: id, isActive: true }, data: { isActive: false, endedAt: now } });
        if (existing.tableId) {
          const otherActive = await tx.order.count({ where: { tenantId, tableId: existing.tableId, id: { not: id }, status: { in: ACTIVE_ORDER_STATUSES } } });
          if (otherActive === 0) {
            const res = await tx.diningTable.updateMany({ where: { id: existing.tableId, tenantId, status: 'OCCUPIED' }, data: { status: 'AVAILABLE' } });
            tableFreed = res.count > 0;
            await tx.waiterAssignment.updateMany({ where: { tenantId, tableId: existing.tableId, isActive: true }, data: { isActive: false, endedAt: now } });
          }
        }
      }

      await tx.orderStatusHistory.create({
        data: { tenantId, orderId: id, fromStatus: existing.status, toStatus: dto.status, changedById: user.userId, changedByType: 'USER', note },
      });
      await this.audit.log(
        { tenantId, actorUserId: user.userId, action: 'order.status_changed', entityType: 'Order', entityId: id, before: { status: existing.status }, after: { status: dto.status, note }, ...meta },
        tx,
      );
    });

    const order = await this.get(tenantId, id);
    await this.emitOrderEvent(tenantId, dto.status, order);
    if (tableFreed && order.tableId) {
      this.realtime.emitToTenant(tenantId, 'table.status_changed', { id: order.tableId, branchId: order.branchId, status: 'AVAILABLE', updatedAt: now.toISOString() });
    }
    return order;
  }

  async emitOrderEvent(tenantId: string, status: string, order: { id: string; orderNumber: string; status: string; type: string; source: string; branchId: string; tableId: string | null; totalMinor: number; currency: string; updatedAt: Date }) {
    this.realtime.emitToTenant(tenantId, `order.${status.toLowerCase()}`, {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      type: order.type,
      source: order.source,
      branchId: order.branchId,
      tableId: order.tableId,
      totalMinor: order.totalMinor,
      currency: order.currency,
      updatedAt: order.updatedAt.toISOString(),
    });
  }
}

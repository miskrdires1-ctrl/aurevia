import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { GuestCreateOrderDto, GuestServiceRequestDto } from './dto/order.dto';
import { OrdersService } from './orders.service';

interface Meta {
  ipAddress?: string;
  userAgent?: string;
}

interface GuestContext {
  qrId: string;
  tenantId: string;
  branchId: string;
  tableId: string | null;
  roomId: string | null;
  targetType: 'TABLE' | 'ROOM' | 'SERVICE_POINT';
  tenantName: string;
  branchName: string;
  tableName: string | null;
  roomNumber: string | null;
  currency: string;
  taxRateBps: number;
  serviceChargeBps: number;
}

const GUEST_ORDER_SELECT = {
  id: true,
  orderNumber: true,
  type: true,
  status: true,
  guestName: true,
  guestCount: true,
  notes: true,
  currency: true,
  subtotalMinor: true,
  discountMinor: true,
  serviceChargeMinor: true,
  taxMinor: true,
  totalMinor: true,
  placedAt: true,
  confirmedAt: true,
  preparingAt: true,
  readyAt: true,
  servedAt: true,
  completedAt: true,
  cancelledAt: true,
  table: { select: { name: true, code: true } },
  items: {
    orderBy: { createdAt: 'asc' as const },
    select: {
      id: true,
      nameSnapshot: true,
      variantNameSnapshot: true,
      quantity: true,
      unitPriceMinor: true,
      modifiersSnapshot: true,
      modifiersTotalMinor: true,
      lineSubtotalMinor: true,
      taxMinor: true,
      lineTotalMinor: true,
      specialInstructions: true,
      status: true,
      prepMinutes: true,
    },
  },
  paymentRequests: {
    orderBy: { createdAt: 'desc' as const },
    take: 3,
    select: {
      id: true,
      amountMinor: true,
      currency: true,
      status: true,
      channels: true,
      note: true,
      sentAt: true,
      receivedAt: true,
      proofUploadedAt: true,
      paymentId: true,
    },
  },
  payments: {
    where: { status: { in: ['COMPLETED', 'PARTIALLY_REFUNDED', 'PENDING', 'PROCESSING'] as ('COMPLETED' | 'PARTIALLY_REFUNDED' | 'PENDING' | 'PROCESSING')[] } },
    orderBy: { createdAt: 'desc' as const },
    take: 5,
    select: {
      id: true,
      methodKind: true,
      amountMinor: true,
      currency: true,
      status: true,
      reference: true,
      providerReference: true,
      verifiedAt: true,
      createdAt: true,
    },
  },
} as const;

@Injectable()
export class GuestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  /**
   * Resolve a guest QR token. The token is the only credential a guest has:
   * it is random, revocable, optional-expiring, and resolves to exactly one tenant/branch/table.
   */
  private async resolve(token: string): Promise<GuestContext> {
    if (typeof token !== 'string' || token.length < 16 || token.length > 128 || !/^[A-Za-z0-9_-]+$/.test(token)) {
      throw new NotFoundException('This QR code is not valid');
    }
    const now = new Date();
    const ctx = await this.prisma.runAsSystem(async () => {
      const qr = await this.prisma.qRCode.findUnique({
        where: { token },
        include: {
          tenant: { select: { id: true, name: true, status: true, currency: true, taxRateBps: true, serviceChargeBps: true, deletedAt: true } },
          branch: { select: { id: true, name: true, isActive: true, deletedAt: true } },
          table: { select: { id: true, name: true, code: true, status: true, isActive: true, deletedAt: true } },
          room: { select: { id: true, number: true, isActive: true, deletedAt: true } },
        },
      });
      if (!qr) return null;
      const valid =
        qr.isActive &&
        !qr.revokedAt &&
        (!qr.expiresAt || qr.expiresAt.getTime() > now.getTime()) &&
        qr.tenant.status === 'ACTIVE' &&
        !qr.tenant.deletedAt &&
        qr.branch.isActive &&
        !qr.branch.deletedAt &&
        (qr.targetType === 'TABLE'
          ? !!qr.table && qr.table.isActive && !qr.table.deletedAt
          : qr.targetType === 'ROOM'
            ? !!qr.room && qr.room.isActive && !qr.room.deletedAt
            : true);
      if (!valid) return null;
      return {
        qrId: qr.id,
        tenantId: qr.tenantId,
        branchId: qr.branchId,
        tableId: qr.targetType === 'TABLE' ? qr.tableId : null,
        roomId: qr.targetType === 'ROOM' ? qr.roomId : null,
        targetType: qr.targetType,
        tenantName: qr.tenant.name,
        branchName: qr.branch.name,
        tableName: qr.table?.name ?? null,
        roomNumber: qr.room?.number ?? null,
        currency: qr.tenant.currency,
        taxRateBps: qr.tenant.taxRateBps,
        serviceChargeBps: qr.tenant.serviceChargeBps,
      };
    });
    if (!ctx) throw new NotFoundException('This QR code is no longer active. Please ask a member of staff for help.');
    return ctx;
  }

  private contextView(ctx: GuestContext) {
    return {
      businessName: ctx.tenantName,
      branchName: ctx.branchName,
      tableName: ctx.tableName,
      roomNumber: ctx.roomNumber,
      targetType: ctx.targetType,
      currency: ctx.currency,
      taxRateBps: ctx.taxRateBps,
      serviceChargeBps: ctx.serviceChargeBps,
    };
  }

  async session(token: string) {
    const ctx = await this.resolve(token);
    return this.contextView(ctx);
  }

  async menu(token: string) {
    const ctx = await this.resolve(token);
    const data = await this.prisma.runWithTenant(ctx.tenantId, async () => {
      const menu =
        (await this.prisma.menu.findFirst({
          where: { tenantId: ctx.tenantId, branchId: ctx.branchId, deletedAt: null, isActive: true, isDefault: true },
          orderBy: { createdAt: 'asc' },
          select: { id: true, name: true, description: true },
        })) ??
        (await this.prisma.menu.findFirst({
          where: { tenantId: ctx.tenantId, branchId: ctx.branchId, deletedAt: null, isActive: true },
          orderBy: { createdAt: 'asc' },
          select: { id: true, name: true, description: true },
        }));
      if (!menu) return { menuName: null as string | null, categories: [] };
      const categories = await this.prisma.menuCategory.findMany({
        where: { tenantId: ctx.tenantId, menuId: menu.id, deletedAt: null, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          description: true,
          items: {
            where: { deletedAt: null, isActive: true },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            select: {
              id: true,
              name: true,
              description: true,
              imageUrl: true,
              basePriceMinor: true,
              dietaryTags: true,
              allergens: true,
              prepMinutes: true,
              isAvailable: true,
              variants: {
                where: { isActive: true },
                orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
                select: { id: true, name: true, priceMinor: true, priceDeltaMinor: true, isDefault: true, sortOrder: true },
              },
              modifierGroups: {
                where: { group: { isActive: true } },
                orderBy: { sortOrder: 'asc' },
                select: {
                  group: {
                    select: {
                      id: true,
                      name: true,
                      selectionType: true,
                      isRequired: true,
                      minSelections: true,
                      maxSelections: true,
                      modifiers: {
                        where: { isActive: true },
                        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
                        select: { id: true, name: true, priceDeltaMinor: true, isDefault: true, sortOrder: true },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });
      return {
        menuName: menu.name,
        categories: categories
          .filter((c) => c.items.length > 0)
          .map((c) => ({
            id: c.id,
            name: c.name,
            description: c.description,
            items: c.items.map((i) => ({
              id: i.id,
              name: i.name,
              description: i.description,
              imageUrl: i.imageUrl,
              basePriceMinor: i.basePriceMinor,
              dietaryTags: i.dietaryTags,
              allergens: i.allergens,
              prepMinutes: i.prepMinutes,
              isAvailable: i.isAvailable,
              variants: i.variants.map((v) => ({ id: v.id, name: v.name, priceMinor: v.priceMinor, priceDeltaMinor: v.priceDeltaMinor, isDefault: v.isDefault })),
              modifierGroups: i.modifierGroups.map((mg) => ({
                id: mg.group.id,
                name: mg.group.name,
                selectionType: mg.group.selectionType,
                isRequired: mg.group.isRequired,
                minSelections: mg.group.minSelections,
                maxSelections: mg.group.maxSelections,
                modifiers: mg.group.modifiers.map((m) => ({ id: m.id, name: m.name, priceDeltaMinor: m.priceDeltaMinor, isDefault: m.isDefault })),
              })),
            })),
          })),
      };
    });
    return { ...this.contextView(ctx), ...data };
  }

  async createOrder(token: string, dto: GuestCreateOrderDto, idempotencyKey: string) {
    const ctx = await this.resolve(token);
    const { order, created } = await this.prisma.runWithTenant(ctx.tenantId, async () => {
      // Guest orders go straight to the kitchen and to the waiter assigned to the table.
      let waiterId: string | null = null;
      if (ctx.tableId) {
        const assignment = await this.prisma.waiterAssignment.findFirst({
          where: { tenantId: ctx.tenantId, tableId: ctx.tableId, isActive: true },
          orderBy: { assignedAt: 'desc' },
          select: { waiterId: true },
        });
        waiterId = assignment?.waiterId ?? null;
      }
      return this.orders.createOrder({
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        tableId: ctx.tableId,
        roomId: ctx.roomId,
        type: ctx.tableId ? 'DINE_IN' : ctx.roomId ? 'ROOM_SERVICE' : 'TAKEAWAY',
        source: 'GUEST_QR',
        confirmImmediately: true,
        guestName: dto.guestName?.trim() || null,
        guestCount: dto.guestCount ?? null,
        notes: dto.notes?.trim() || null,
        waiterId,
        createdById: null,
        qrCodeId: ctx.qrId,
        idempotencyKey,
        lines: dto.items,
      });
    });
    return { order: await this.getOrder(ctx, order.id), created };
  }

  private async getOrder(ctx: GuestContext, orderId: string) {
    const scope: Prisma.OrderWhereInput[] = [{ qrCodeId: ctx.qrId }];
    if (ctx.tableId) scope.push({ tableId: ctx.tableId });
    if (ctx.roomId) scope.push({ roomId: ctx.roomId });
    const order = await this.prisma.runWithTenant(ctx.tenantId, () =>
      this.prisma.order.findFirst({
        where: { id: orderId, tenantId: ctx.tenantId, branchId: ctx.branchId, OR: scope },
        select: GUEST_ORDER_SELECT,
      }),
    );
    if (!order) throw new NotFoundException('Order not found');
    return this.withEta(order);
  }

  /** Adds the kitchen ETA: the longest prep time of the ordered dishes, counted from confirmation. */
  private withEta<T extends {
    status: string;
    placedAt: Date;
    confirmedAt: Date | null;
    readyAt: Date | null;
    items: Array<{ status: string; prepMinutes: number | null }>;
  }>(order: T) {
    const activeItems = order.items.filter((i) => i.status !== 'CANCELLED');
    const estimatedPrepMinutes = activeItems.length ? Math.max(1, ...activeItems.map((i) => i.prepMinutes ?? 15)) : null;
    const done = Boolean(order.readyAt) || order.status === 'CANCELLED';
    const base = order.confirmedAt ?? order.placedAt;
    const etaAt = !done && estimatedPrepMinutes !== null ? new Date(base.getTime() + estimatedPrepMinutes * 60_000).toISOString() : null;
    return { ...order, estimatedPrepMinutes, etaAt };
  }

  async trackOrder(token: string, orderId: string) {
    const ctx = await this.resolve(token);
    if (!/^[0-9a-f-]{36}$/i.test(orderId)) throw new NotFoundException('Order not found');
    return this.getOrder(ctx, orderId);
  }

  async createServiceRequest(token: string, dto: GuestServiceRequestDto, meta: Meta) {
    const ctx = await this.resolve(token);
    if (dto.type === 'FEEDBACK' && !dto.rating) throw new BadRequestException('Please choose a rating from 1 to 5');
    const tableLabel = ctx.tableName ? (/^table\b/i.test(ctx.tableName) ? ctx.tableName : `Table ${ctx.tableName}`) : null;
    const roomLabel = ctx.roomNumber ? (/^room\b/i.test(ctx.roomNumber) ? ctx.roomNumber : `Room ${ctx.roomNumber}`) : null;
    const guestLabel = tableLabel ?? roomLabel;

    const created = await this.prisma.runWithTenant(ctx.tenantId, async () => {
      const request = await this.prisma.serviceRequest.create({
        data: {
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          tableId: ctx.tableId,
          roomId: ctx.roomId,
          qrCodeId: ctx.qrId,
          type: dto.type,
          message: dto.message?.trim() || null,
          rating: dto.type === 'FEEDBACK' ? (dto.rating ?? null) : null,
          guestLabel,
        },
      });
      await this.audit.log(
        { tenantId: ctx.tenantId, actorType: 'GUEST', action: 'service_request.created', entityType: 'ServiceRequest', entityId: request.id, after: { type: request.type, guestLabel, rating: request.rating }, ...meta },
      );
      return request;
    });

    this.realtime.emitToTenant(ctx.tenantId, 'service_request.created', {
      id: created.id,
      branchId: created.branchId,
      tableId: created.tableId,
      roomId: created.roomId,
      type: created.type,
      status: created.status,
      message: created.message,
      rating: created.rating,
      guestLabel: created.guestLabel,
      createdAt: created.createdAt.toISOString(),
    });
    return { id: created.id, type: created.type, status: created.status, message: created.message, rating: created.rating, createdAt: created.createdAt };
  }
}

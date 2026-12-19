import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ServiceRequestStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ListServiceRequestsQueryDto, UpdateServiceRequestDto } from './dto/order.dto';

interface Meta {
  ipAddress?: string;
  userAgent?: string;
}

const REQUEST_INCLUDE = {
  table: { select: { id: true, name: true, code: true } },
  order: { select: { id: true, orderNumber: true, status: true } },
  handledBy: { select: { id: true, firstName: true, lastName: true } },
} as const;

@Injectable()
export class ServiceRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async list(tenantId: string, query: ListServiceRequestsQueryDto) {
    const where: Prisma.ServiceRequestWhereInput = { tenantId };
    if (query.branchId) where.branchId = query.branchId;
    if (query.status) where.status = query.status;
    if (query.type) where.type = query.type;
    const [total, rows] = await Promise.all([
      this.prisma.serviceRequest.count({ where }),
      this.prisma.serviceRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
        include: REQUEST_INCLUDE,
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, rows };
  }

  async update(tenantId: string, id: string, dto: UpdateServiceRequestDto, user: AuthUser, meta: Meta) {
    const existing = await this.prisma.serviceRequest.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Service request not found');
    const to = dto.status as ServiceRequestStatus;
    this.assertTransition(existing.status, to);

    const now = new Date();
    const data: Prisma.ServiceRequestUpdateInput = { status: to, handledBy: { connect: { id: user.userId } } };
    if (to === 'ACKNOWLEDGED') data.acknowledgedAt = now;
    if (to === 'RESOLVED' || to === 'CLOSED') {
      data.resolvedAt = existing.resolvedAt ?? now;
      if (!existing.acknowledgedAt) data.acknowledgedAt = now;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const request = await tx.serviceRequest.update({ where: { id }, data, include: REQUEST_INCLUDE });
      await this.audit.log(
        { tenantId, actorUserId: user.userId, action: 'service_request.updated', entityType: 'ServiceRequest', entityId: id, before: { status: existing.status }, after: { status: request.status }, ...meta },
        tx,
      );
      return request;
    });

    this.realtime.emitToTenant(tenantId, 'service_request.updated', {
      id: updated.id,
      branchId: updated.branchId,
      tableId: updated.tableId,
      roomId: updated.roomId,
      type: updated.type,
      status: updated.status,
      updatedAt: now.toISOString(),
    });
    return updated;
  }

  private assertTransition(from: ServiceRequestStatus, to: ServiceRequestStatus): void {
    if (from === to) throw new BadRequestException(`Request is already ${from}`);
    const allowed: Record<ServiceRequestStatus, ServiceRequestStatus[]> = {
      OPEN: ['ACKNOWLEDGED', 'RESOLVED', 'CLOSED'],
      ACKNOWLEDGED: ['RESOLVED', 'CLOSED'],
      RESOLVED: ['CLOSED'],
      CLOSED: [],
    };
    if (!allowed[from].includes(to)) throw new BadRequestException(`A request in status ${from} cannot be moved to ${to}`);
  }
}

import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QRCode } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateQrCodeDto, ListQrCodesQueryDto } from './dto/service.dto';

interface Meta {
  ipAddress?: string;
  userAgent?: string;
}

const QR_INCLUDE = {
  branch: { select: { id: true, name: true } },
  table: { select: { id: true, name: true, code: true, status: true } },
  room: { select: { id: true, number: true, floor: true } },
} as const;

@Injectable()
export class QrService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  private guestBase(): string {
    return (this.config.get<string>('GUEST_APP_URL', 'http://localhost:3000/guest') ?? 'http://localhost:3000/guest').replace(/\/+$/, '');
  }

  present<T extends QRCode>(qr: T) {
    const expiresAt = qr.expiresAt;
    return {
      ...qr,
      guestUrl: `${this.guestBase()}/${qr.token}`,
      isRedeemable: qr.isActive && !qr.revokedAt && (!expiresAt || expiresAt.getTime() > Date.now()),
    };
  }

  async list(tenantId: string, query: ListQrCodesQueryDto) {
    const rows = await this.prisma.qRCode.findMany({
      where: {
        tenantId,
        ...(query.branchId ? { branchId: query.branchId } : {}),
        ...(query.tableId ? { tableId: query.tableId } : {}),
        ...(query.includeRevoked === 'true' ? {} : { isActive: true, revokedAt: null }),
      },
      orderBy: { createdAt: 'desc' },
      include: QR_INCLUDE,
    });
    return rows.map((qr) => this.present(qr));
  }

  async create(tenantId: string, dto: CreateQrCodeDto, actorId: string, meta: Meta) {
    if (!dto.tableId && !dto.roomId) throw new BadRequestException('Provide a tableId or a roomId');
    if (dto.tableId && dto.roomId) throw new BadRequestException('Provide either a tableId or a roomId, not both');

    let branchId: string;
    let targetType: 'TABLE' | 'ROOM';
    let label = dto.label?.trim() || null;

    if (dto.tableId) {
      const table = await this.prisma.diningTable.findFirst({ where: { id: dto.tableId, tenantId, deletedAt: null } });
      if (!table) throw new NotFoundException('Table not found');
      branchId = table.branchId;
      targetType = 'TABLE';
      label = label ?? (/^table\b/i.test(table.name) ? table.name : `Table ${table.name}`);
    } else {
      const room = await this.prisma.room.findFirst({ where: { id: dto.roomId!, tenantId, deletedAt: null }, include: { property: { select: { branchId: true } } } });
      if (!room) throw new NotFoundException('Room not found');
      branchId = room.property.branchId;
      targetType = 'ROOM';
      label = label ?? (/^room\b/i.test(room.number) ? room.number : `Room ${room.number}`);
    }

    let expiresAt: Date | null = null;
    if (dto.expiresAt) {
      expiresAt = new Date(dto.expiresAt);
      if (Number.isNaN(expiresAt.getTime())) throw new BadRequestException('expiresAt is not a valid date');
      if (expiresAt.getTime() <= Date.now()) throw new BadRequestException('expiresAt must be in the future');
    }

    const token = randomBytes(24).toString('base64url');
    const qr = await this.prisma.qRCode.create({
      data: {
        tenantId,
        branchId,
        token,
        targetType,
        tableId: dto.tableId ?? null,
        roomId: dto.roomId ?? null,
        label,
        expiresAt,
      },
      include: QR_INCLUDE,
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'qr.created', entityType: 'QRCode', entityId: qr.id, after: { targetType, tableId: qr.tableId, roomId: qr.roomId, label: qr.label, expiresAt }, ...meta });
    return this.present(qr);
  }

  async revoke(tenantId: string, id: string, actorId: string, meta: Meta) {
    const existing = await this.prisma.qRCode.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('QR code not found');
    if (!existing.isActive || existing.revokedAt) throw new ConflictException('QR code is already revoked');
    const qr = await this.prisma.qRCode.update({ where: { id }, data: { isActive: false, revokedAt: new Date() }, include: QR_INCLUDE });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'qr.revoked', entityType: 'QRCode', entityId: id, before: { isActive: true }, after: { isActive: false }, ...meta });
    return this.present(qr);
  }

  async rotate(tenantId: string, id: string, actorId: string, meta: Meta) {
    const existing = await this.prisma.qRCode.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('QR code not found');
    if (!existing.isActive || existing.revokedAt) throw new ConflictException('Revoked QR codes cannot be rotated — generate a new one');
    const now = new Date();
    const token = randomBytes(24).toString('base64url');
    const qr = await this.prisma.$transaction(async (tx) => {
      await tx.qRCode.update({ where: { id }, data: { isActive: false, revokedAt: now } });
      return tx.qRCode.create({
        data: {
          tenantId,
          branchId: existing.branchId,
          token,
          targetType: existing.targetType,
          tableId: existing.tableId,
          roomId: existing.roomId,
          label: existing.label,
          expiresAt: existing.expiresAt,
        },
        include: QR_INCLUDE,
      });
    });
    await this.audit.log({ tenantId, actorUserId: actorId, action: 'qr.rotated', entityType: 'QRCode', entityId: qr.id, before: { replacedQrCodeId: id }, after: { targetType: qr.targetType, tableId: qr.tableId, roomId: qr.roomId }, ...meta });
    return this.present(qr);
  }
}

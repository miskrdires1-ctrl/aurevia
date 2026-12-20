import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentProvider, PaymentProviderKind, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { decryptSecret, encryptSecret, randomToken, sha256Hex } from '../common/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { PAYMENT_METHODS, PaymentMethod, UpdateProviderDto } from './dto/finance.dto';
import { Meta } from './finance.util';
import { PAYMENT_ADAPTERS, PaymentAdapter, ProviderRuntime, getPaymentAdapter } from './payment-adapters/payment-adapters';

interface StoredSecrets {
  credentials?: Record<string, unknown>;
  webhookSecret?: string;
}

const PROVIDER_META: Record<PaymentMethod, { name: string; kind: PaymentProviderKind }> = {
  CASH: { name: 'Cash', kind: 'MANUAL' },
  BANK_TRANSFER: { name: 'Bank transfer', kind: 'BANK' },
  TELEBIRR: { name: 'Telebirr', kind: 'MOBILE_MONEY' },
  CBE_BIRR: { name: 'CBE Birr', kind: 'MOBILE_MONEY' },
  BOA: { name: 'Bank of Abyssinia (BOA)', kind: 'BANK' },
  CARD: { name: 'Card', kind: 'CARD' },
};

@Injectable()
export class ProvidersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  private encryptionKey(): string {
    const key = this.config.get<string>('APP_ENCRYPTION_KEY');
    if (!key) throw new Error('APP_ENCRYPTION_KEY is not configured');
    return key;
  }

  private decryptStore(row: PaymentProvider | null): StoredSecrets {
    if (!row?.credentialsEncrypted) return {};
    try {
      const parsed = JSON.parse(decryptSecret(row.credentialsEncrypted, this.encryptionKey())) as StoredSecrets;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private encryptStore(store: StoredSecrets): string {
    return encryptSecret(JSON.stringify(store), this.encryptionKey());
  }

  private toRuntime(code: PaymentMethod, row: PaymentProvider | null): ProviderRuntime {
    if (!row) {
      return { code, providerId: null, hasRow: false, isEnabled: false, hasCredentials: false, hasWebhookSecret: false, providerKind: null, config: null };
    }
    const store = this.decryptStore(row);
    const hasCredentials = Boolean(store.credentials && typeof store.credentials === 'object' && Object.keys(store.credentials).length > 0);
    const hasWebhookSecret = typeof store.webhookSecret === 'string' && store.webhookSecret.length > 0;
    return {
      code,
      providerId: row.id,
      hasRow: true,
      isEnabled: row.isEnabled,
      hasCredentials,
      hasWebhookSecret,
      providerKind: row.kind,
      config: (row.config as Record<string, unknown> | null) ?? null,
    };
  }

  async runtimeMap(tenantId: string): Promise<Map<PaymentMethod, ProviderRuntime>> {
    const rows = await this.prisma.paymentProvider.findMany({ where: { tenantId } });
    const byCode = new Map(rows.map((r) => [r.code.toUpperCase(), r]));
    const out = new Map<PaymentMethod, ProviderRuntime>();
    for (const code of PAYMENT_METHODS) out.set(code, this.toRuntime(code, byCode.get(code) ?? null));
    return out;
  }

  /** Plaintext webhook signing secret for signature verification. Never returned by any API. */
  decryptWebhookSecret(row: PaymentProvider): string | null {
    const store = this.decryptStore(row);
    return typeof store.webhookSecret === 'string' && store.webhookSecret.length > 0 ? store.webhookSecret : null;
  }

  async list(tenantId: string, includeWebhookPaths: boolean) {
    const rows = await this.prisma.paymentProvider.findMany({ where: { tenantId } });
    const byCode = new Map(rows.map((r) => [r.code.toUpperCase(), r]));
    const apiPrefix = this.config.get<string>('API_PREFIX', 'api/v1');
    return PAYMENT_ADAPTERS.map((adapter: PaymentAdapter) => {
      const row = byCode.get(adapter.code) ?? null;
      const runtime = this.toRuntime(adapter.code, row);
      const availability = adapter.availability(runtime);
      const isBuiltIn = adapter.mode !== 'EXTERNAL';
      return {
        code: adapter.code,
        label: adapter.label,
        kind: adapter.kind,
        mode: adapter.mode,
        description: adapter.description,
        pendingHint: adapter.pendingHint,
        isBuiltIn,
        isEnabled: row ? row.isEnabled : isBuiltIn,
        isConfigured: isBuiltIn ? true : runtime.hasCredentials && runtime.hasWebhookSecret,
        isConnected: row?.isConnected ?? false,
        hasCredentials: runtime.hasCredentials,
        hasWebhookSecret: runtime.hasWebhookSecret,
        webhookSecretSet: Boolean(row?.webhookSecretHash),
        webhookPath: includeWebhookPaths && row?.webhookKey ? `/${apiPrefix}/payments/webhooks/${adapter.code.toLowerCase()}/${row.webhookKey}` : null,
        available: availability.available,
        availabilityReason: availability.reason,
        config: (row?.config as Record<string, unknown> | null) ?? null,
        lastVerifiedAt: row?.lastVerifiedAt ?? null,
        updatedAt: row?.updatedAt ?? null,
      };
    });
  }

  async update(tenantId: string, rawCode: string, dto: UpdateProviderDto, user: AuthUser, meta: Meta) {
    const code = rawCode.toUpperCase();
    if (!(PAYMENT_METHODS as readonly string[]).includes(code)) throw new NotFoundException('Unknown payment method');
    const adapter = getPaymentAdapter(code as PaymentMethod);
    if (adapter.mode === 'CASH') throw new BadRequestException('Cash is built in and has no configurable provider settings');
    if (adapter.mode === 'MANUAL' && (dto.credentials !== undefined || dto.webhookSecret !== undefined)) {
      throw new BadRequestException(`${adapter.label} payments are confirmed manually against the transaction reference and do not use provider credentials or webhook secrets`);
    }
    if (dto.credentials) {
      for (const [k, v] of Object.entries(dto.credentials)) {
        if (!['string', 'number', 'boolean'].includes(typeof v)) throw new BadRequestException(`credentials.${k} must be a string, number or boolean`);
      }
    }
    if (dto.config && JSON.stringify(dto.config).length > 4000) throw new BadRequestException('Provider config is too large (max 4 KB)');

    const existing = await this.prisma.paymentProvider.findFirst({ where: { tenantId, code } });
    const store = existing ? this.decryptStore(existing) : {};
    if (dto.credentials) store.credentials = { ...(store.credentials ?? {}), ...(dto.credentials as Record<string, unknown>) };
    if (dto.webhookSecret) store.webhookSecret = dto.webhookSecret;
    const hasStored = Boolean((store.credentials && Object.keys(store.credentials).length) || store.webhookSecret);
    if (hasStored && JSON.stringify(store).length > 8000) throw new BadRequestException('Provider credentials are too large (max 8 KB)');

    const data = {
      name: PROVIDER_META[code as PaymentMethod].name,
      kind: PROVIDER_META[code as PaymentMethod].kind,
      isEnabled: dto.isEnabled ?? existing?.isEnabled ?? false,
      credentialsEncrypted: hasStored ? this.encryptStore(store) : null,
      webhookSecretHash: dto.webhookSecret ? sha256Hex(dto.webhookSecret) : existing?.webhookSecretHash ?? null,
      config: dto.config !== undefined ? (dto.config as Prisma.InputJsonValue) : undefined,
      webhookKey: existing?.webhookKey ?? randomToken(18),
    };

    const saved = existing
      ? await this.prisma.paymentProvider.update({ where: { id: existing.id }, data })
      : await this.prisma.paymentProvider.create({ data: { ...data, tenantId, code } });

    await this.audit.log({
      tenantId,
      actorUserId: user.userId,
      action: 'payment_provider.updated',
      entityType: 'PaymentProvider',
      entityId: saved.id,
      before: existing ? { isEnabled: existing.isEnabled, hasCredentials: Boolean(existing.credentialsEncrypted), webhookSecretSet: Boolean(existing.webhookSecretHash) } : undefined,
      after: { code, isEnabled: saved.isEnabled, hasCredentials: hasStored, webhookSecretSet: Boolean(saved.webhookSecretHash), config: saved.config ?? null },
      ...meta,
    });

    const list = await this.list(tenantId, true);
    return list.find((p) => p.code === code);
  }
}

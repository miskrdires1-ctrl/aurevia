import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BusinessType, Prisma, TenantStatus, User } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { OWNER_ROLE_CODE } from '../rbac/rbac.constants';
import { RbacService } from '../rbac/rbac.service';
import { RegisterBusinessDto } from './dto/auth.dto';
import { PasswordService } from './password.service';
import { IssuedTokens, SessionMeta, TokenService } from './token.service';

function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || 'business';
}

const DEFAULT_TENANT_TAX_BPS = 1500;
const DEFAULT_TRIAL_DAYS = 14;

export interface AuthResult extends IssuedTokens {
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    tenantId: string | null;
    isPlatformAdmin: boolean;
  };
}

@Injectable()
export class AuthService {
  private readonly maxFailedAttempts: number;
  private readonly lockMinutes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {
    this.maxFailedAttempts = this.config.get<number>('AUTH_MAX_FAILED_ATTEMPTS', 5);
    this.lockMinutes = this.config.get<number>('AUTH_LOCK_MINUTES', 15);
  }

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private async uniqueSlug(tx: Prisma.TransactionClient, name: string): Promise<string> {
    const base = slugify(name);
    let candidate = base;
    for (let i = 0; i < 50; i++) {
      const existing = await tx.tenant.findUnique({ where: { slug: candidate }, select: { id: true } });
      if (!existing) return candidate;
      candidate = `${base}-${i + 2}`;
    }
    return `${base}-${Date.now().toString(36)}`;
  }

  private toAuthResult(user: User, tokens: IssuedTokens): AuthResult {
    return {
      ...tokens,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        tenantId: user.tenantId,
        isPlatformAdmin: user.isPlatformAdmin,
      },
    };
  }

  // ── Business registration ────────────────────────────────────────────────
  async registerBusiness(dto: RegisterBusinessDto, meta: SessionMeta): Promise<AuthResult & { tenant: { id: string; name: string; slug: string }; branchId: string }> {
    return this.prisma.runAsSystem(() => this.registerBusinessInSystem(dto, meta));
  }

  private async registerBusinessInSystem(dto: RegisterBusinessDto, meta: SessionMeta): Promise<AuthResult & { tenant: { id: string; name: string; slug: string }; branchId: string }> {
    this.passwords.assertPolicy(dto.password);
    const email = this.normalizeEmail(dto.email);
    const planCode = (dto.planCode ?? 'STARTER').toUpperCase();

    const existingUser = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existingUser) throw new BadRequestException('An account with this email already exists');

    const passwordHash = await this.passwords.hash(dto.password);

    const result = await this.prisma.$transaction(async (tx) => {
      const plan = await tx.subscriptionPlan.findFirst({ where: { code: planCode, isActive: true } });
      if (!plan) throw new BadRequestException('Unknown or inactive subscription plan');

      const slug = await this.uniqueSlug(tx, dto.businessName);
      const tenant = await tx.tenant.create({
        data: {
          name: dto.businessName.trim(),
          slug,
          businessType: dto.businessType ?? BusinessType.HOTEL_AND_RESTAURANT,
          currency: 'ETB',
          timezone: 'Africa/Addis_Ababa',
          locale: 'en',
          taxRateBps: DEFAULT_TENANT_TAX_BPS,
          serviceChargeBps: 0,
          email,
          phone: dto.phone,
        },
      });

      const trialDays = plan.trialDays > 0 ? plan.trialDays : DEFAULT_TRIAL_DAYS;
      const trialEndsAt = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000);
      await tx.subscription.create({
        data: { tenantId: tenant.id, planId: plan.id, status: 'TRIALING', trialEndsAt, currentPeriodEnd: trialEndsAt },
      });

      const branch = await tx.branch.create({
        data: { tenantId: tenant.id, name: dto.branchName?.trim() || 'Main Branch', code: 'MAIN', address: tenant.address ?? undefined },
      });

      await this.rbac.seedTenantRoles(tx, tenant.id);

      const user = await tx.user.create({
        data: {
          tenantId: tenant.id,
          email,
          phone: dto.phone,
          passwordHash,
          firstName: dto.ownerFirstName.trim(),
          lastName: dto.ownerLastName.trim(),
          status: 'ACTIVE',
        },
      });

      const ownerRole = await tx.role.findUniqueOrThrow({ where: { tenantId_code: { tenantId: tenant.id, code: OWNER_ROLE_CODE } } });
      await tx.userRole.create({ data: { userId: user.id, roleId: ownerRole.id } });

      const tokens = await this.tokens.createSession(user, meta, { client: tx });

      await this.audit.log(
        {
          tenantId: tenant.id,
          actorUserId: user.id,
          actorType: 'USER',
          action: 'tenant.registered',
          entityType: 'Tenant',
          entityId: tenant.id,
          after: { name: tenant.name, slug: tenant.slug, planCode: plan.code },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return { tenant, user, tokens, branchId: branch.id };
    }, { timeout: 20000 });

    await this.audit.log({
      tenantId: result.tenant.id,
      actorUserId: result.user.id,
      action: 'auth.login',
      entityType: 'Session',
      entityId: result.tokens.sessionId,
      metadata: { via: 'register-business' },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      ...this.toAuthResult(result.user, result.tokens),
      tenant: { id: result.tenant.id, name: result.tenant.name, slug: result.tenant.slug },
      branchId: result.branchId,
    };
  }

  // ── Login ────────────────────────────────────────────────────────────────
  async login(emailRaw: string, password: string, meta: SessionMeta): Promise<AuthResult> {
    return this.prisma.runAsSystem(() => this.loginInSystem(emailRaw, password, meta));
  }

  private async loginInSystem(emailRaw: string, password: string, meta: SessionMeta): Promise<AuthResult> {
    const email = this.normalizeEmail(emailRaw);
    const user = await this.prisma.user.findFirst({ where: { email, deletedAt: null }, include: { tenant: true } });
    const now = new Date();

    if (!user) {
      await this.recordLoginAttempt({ email, success: false, failureReason: 'unknown_email', meta });
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      await this.recordLoginAttempt({ email, success: false, failureReason: 'locked', meta, tenantId: user.tenantId, userId: user.id });
      throw new UnauthorizedException('Account is temporarily locked. Try again later.');
    }

    const valid = await this.passwords.verify(user.passwordHash, password);
    if (!valid) {
      const failed = user.failedLoginAttempts + 1;
      const shouldLock = failed >= this.maxFailedAttempts;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: failed,
          lockedUntil: shouldLock ? new Date(now.getTime() + this.lockMinutes * 60 * 1000) : null,
        },
      });
      await this.recordLoginAttempt({ email, success: false, failureReason: 'bad_password', meta, tenantId: user.tenantId, userId: user.id });
      if (shouldLock) {
        await this.prisma.securityEvent.create({
          data: {
            tenantId: user.tenantId,
            userId: user.id,
            type: 'ACCOUNT_LOCKED',
            severity: 'WARNING',
            metadata: { failedAttempts: failed, lockedMinutes: this.lockMinutes },
            ipAddress: meta.ipAddress,
          },
        });
      }
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.status !== 'ACTIVE') throw new ForbiddenException('Account is not active');
    if (user.tenantId && user.tenant && user.tenant.status !== TenantStatus.ACTIVE) {
      throw new ForbiddenException('Business account is suspended');
    }

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: now },
    });
    const tokens = await this.tokens.createSession(updated, meta);
    await this.recordLoginAttempt({ email, success: true, meta, tenantId: user.tenantId, userId: user.id });
    await this.audit.log({
      tenantId: user.tenantId,
      actorUserId: user.id,
      actorType: user.isPlatformAdmin ? 'PLATFORM_ADMIN' : 'USER',
      action: 'auth.login',
      entityType: 'Session',
      entityId: tokens.sessionId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return this.toAuthResult(updated, tokens);
  }

  private async recordLoginAttempt(input: {
    email: string;
    success: boolean;
    failureReason?: string;
    meta: SessionMeta;
    tenantId?: string | null;
    userId?: string | null;
  }): Promise<void> {
    await this.prisma.loginAttempt.create({
      data: {
        tenantId: input.tenantId ?? null,
        userId: input.userId ?? null,
        email: input.email,
        success: input.success,
        failureReason: input.failureReason,
        ipAddress: input.meta.ipAddress,
        userAgent: input.meta.userAgent,
      },
    });
  }

  // ── Refresh rotation with reuse detection ────────────────────────────────
  async refresh(refreshTokenRaw: string, meta: SessionMeta): Promise<AuthResult> {
    return this.prisma.runAsSystem(() => this.refreshInSystem(refreshTokenRaw, meta));
  }

  private async refreshInSystem(refreshTokenRaw: string, meta: SessionMeta): Promise<AuthResult> {
    if (!refreshTokenRaw) throw new UnauthorizedException('Refresh token required');
    const hash = this.tokens.refreshTokenHash(refreshTokenRaw);
    const session = await this.prisma.session.findUnique({ where: { refreshTokenHash: hash } });
    if (!session) throw new UnauthorizedException('Invalid refresh token');

    if (session.revokedAt || session.replacedById) {
      await this.handleReuse(session.familyId, session.userId, session.tenantId, meta);
      throw new UnauthorizedException('Refresh token is no longer valid');
    }
    if (session.expiresAt.getTime() <= Date.now()) throw new UnauthorizedException('Session expired');

    const user = await this.prisma.user.findFirst({ where: { id: session.userId, deletedAt: null }, include: { tenant: true } });
    if (!user || user.status !== 'ACTIVE') throw new UnauthorizedException('Account is not active');
    if (user.tenantId && user.tenant && user.tenant.status !== TenantStatus.ACTIVE) {
      throw new ForbiddenException('Business account is suspended');
    }

    const rotated = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.session.updateMany({
        where: { id: session.id, revokedAt: null, replacedById: null },
        data: { revokedAt: new Date() },
      });
      if (claimed.count === 0) return null;
      const fresh = await this.tokens.createSession(user, meta, { familyId: session.familyId, client: tx });
      await tx.session.update({ where: { id: session.id }, data: { replacedById: fresh.sessionId } });
      return fresh;
    });

    if (!rotated) {
      await this.handleReuse(session.familyId, session.userId, session.tenantId, meta);
      throw new UnauthorizedException('Refresh token is no longer valid');
    }
    return this.toAuthResult(user, rotated);
  }

  private async handleReuse(familyId: string, userId: string, tenantId: string | null, meta: SessionMeta): Promise<void> {
    await this.tokens.revokeFamily(familyId);
    await this.prisma.securityEvent.create({
      data: {
        tenantId,
        userId,
        type: 'REFRESH_TOKEN_REUSE',
        severity: 'CRITICAL',
        metadata: { familyId },
        ipAddress: meta.ipAddress,
      },
    });
    await this.audit.log({
      tenantId,
      actorUserId: userId,
      action: 'auth.refresh_reuse_detected',
      entityType: 'SessionFamily',
      entityId: familyId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }

  async logout(auth: AuthUser, refreshToken: string | undefined, meta: SessionMeta): Promise<void> {
    await this.tokens.revokeSession(auth.sessionId);
    if (refreshToken) await this.tokens.revokeByRefreshToken(refreshToken);
    await this.audit.log({
      tenantId: auth.tenantId,
      actorUserId: auth.userId,
      action: 'auth.logout',
      entityType: 'Session',
      entityId: auth.sessionId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }

  async logoutAll(auth: AuthUser, meta: SessionMeta): Promise<void> {
    await this.tokens.revokeAllForUser(auth.userId);
    await this.audit.log({
      tenantId: auth.tenantId,
      actorUserId: auth.userId,
      action: 'auth.logout_all',
      entityType: 'User',
      entityId: auth.userId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }

  // ── Current session profile ──────────────────────────────────────────────
  async me(auth: AuthUser) {
    const user = await this.prisma.user.findFirstOrThrow({
      where: { id: auth.userId, deletedAt: null },
      include: {
        tenant: {
          include: {
            branches: { where: { deletedAt: null, isActive: true }, orderBy: { name: 'asc' } },
            subscriptions: { orderBy: { createdAt: 'desc' }, take: 1, include: { plan: true } },
          },
        },
      },
    });
    const { roles, permissions } = await this.rbac.getEffectivePermissions(user.id);
    const subscription = user.tenant?.subscriptions[0];

    return {
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        firstName: user.firstName,
        lastName: user.lastName,
        status: user.status,
        isPlatformAdmin: user.isPlatformAdmin,
        lastLoginAt: user.lastLoginAt,
        createdAt: user.createdAt,
      },
      tenant: user.tenant
        ? {
            id: user.tenant.id,
            name: user.tenant.name,
            slug: user.tenant.slug,
            businessType: user.tenant.businessType,
            currency: user.tenant.currency,
            timezone: user.tenant.timezone,
            locale: user.tenant.locale,
            taxRateBps: user.tenant.taxRateBps,
            serviceChargeBps: user.tenant.serviceChargeBps,
            phone: user.tenant.phone,
            email: user.tenant.email,
            address: user.tenant.address,
            logoUrl: user.tenant.logoUrl,
          }
        : null,
      subscription: subscription
        ? {
            planCode: subscription.plan.code,
            planName: subscription.plan.name,
            status: subscription.status,
            trialEndsAt: subscription.trialEndsAt,
            currentPeriodEnd: subscription.currentPeriodEnd,
            graceEndsAt: subscription.graceEndsAt,
            features: subscription.plan.features,
            maxBranches: subscription.plan.maxBranches,
            maxUsers: subscription.plan.maxUsers,
            maxRooms: subscription.plan.maxRooms,
          }
        : null,
      branches: user.tenant?.branches.map((b) => ({ id: b.id, name: b.name, code: b.code })) ?? [],
      roles,
      permissions,
    };
  }
}

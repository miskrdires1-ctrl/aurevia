import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';
import { randomToken, sha256Hex, uuidLike } from '../common/crypto';
import { PrismaService } from '../prisma/prisma.service';

export interface AccessTokenPayload {
  sub: string;
  tid: string | null;
  sid: string;
  fid: string;
  pat: boolean;
  typ: 'access';
}

export interface SessionMeta {
  ipAddress?: string;
  userAgent?: string;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  accessTokenExpiresIn: string;
  refreshTokenExpiresAt: Date;
}

type Tx = Pick<PrismaService, 'session'>;

@Injectable()
export class TokenService {
  private readonly accessSecret: string;
  private readonly accessTtl: string;
  private readonly refreshTtlDays: number;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.accessSecret = this.config.getOrThrow<string>('JWT_ACCESS_SECRET');
    this.accessTtl = this.config.get<string>('JWT_ACCESS_TTL', '15m');
    this.refreshTtlDays = this.config.get<number>('REFRESH_TOKEN_TTL_DAYS', 30);
  }

  async signAccessToken(payload: Omit<AccessTokenPayload, 'typ'>): Promise<string> {
    return this.jwt.signAsync(
      { ...payload, typ: 'access' },
      { secret: this.accessSecret, expiresIn: this.accessTtl as unknown as number },
    );
  }

  async verifyAccessToken(token: string): Promise<AccessTokenPayload> {
    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, { secret: this.accessSecret });
      if (payload.typ !== 'access' || !payload.sub || !payload.sid) throw new Error('malformed token');
      return payload;
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }

  private refreshExpiry(): Date {
    return new Date(Date.now() + this.refreshTtlDays * 24 * 60 * 60 * 1000);
  }

  /** Create a new session (and refresh token) for a user. */
  async createSession(
    user: Pick<User, 'id' | 'tenantId' | 'isPlatformAdmin'>,
    meta: SessionMeta,
    opts: { familyId?: string; client?: Tx } = {},
  ): Promise<IssuedTokens> {
    const client = opts.client ?? this.prisma;
    const refreshToken = randomToken(48);
    const familyId = opts.familyId ?? uuidLike();
    const expiresAt = this.refreshExpiry();
    const session = await client.session.create({
      data: {
        userId: user.id,
        tenantId: user.tenantId,
        familyId,
        refreshTokenHash: sha256Hex(refreshToken),
        userAgent: meta.userAgent?.slice(0, 500),
        ipAddress: meta.ipAddress,
        expiresAt,
      },
    });
    const accessToken = await this.signAccessToken({
      sub: user.id,
      tid: user.tenantId,
      sid: session.id,
      fid: familyId,
      pat: user.isPlatformAdmin,
    });
    return {
      accessToken,
      refreshToken,
      sessionId: session.id,
      accessTokenExpiresIn: this.accessTtl,
      refreshTokenExpiresAt: expiresAt,
    };
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.session.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  /** Revoke a specific refresh token by its raw value (used on logout with refresh cookie). */
  async revokeByRefreshToken(refreshToken: string): Promise<void> {
    const hash = sha256Hex(refreshToken);
    await this.prisma.session.updateMany({ where: { refreshTokenHash: hash, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  refreshTokenHash(refreshToken: string): string {
    return sha256Hex(refreshToken);
  }
}

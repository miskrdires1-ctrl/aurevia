import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthUser, AuthenticatedRequest, IS_PUBLIC_KEY } from '../../common/auth.types';
import { ACCESS_COOKIE, WEB_CLIENT_HEADER, WEB_CLIENT_VALUE, parseCookies } from '../../common/request-meta';
import { PrismaService } from '../../prisma/prisma.service';
import { RbacService } from '../../rbac/rbac.service';
import { TokenService } from '../token.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    // Guards run before the request interceptor, so the identity lookups run in system context.
    return this.prisma.runAsSystem(() => this.authenticate(context));
  }

  private async authenticate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const { token, source } = this.extractToken(req);
    if (!token) throw new UnauthorizedException('Authentication required');

    // CSRF defence for cookie-authenticated state-changing requests:
    // custom header + SameSite=Lax cookie + CORS origin allowlist.
    if (source === 'cookie' && !SAFE_METHODS.has(req.method)) {
      const requestedWith = req.headers[WEB_CLIENT_HEADER];
      if (requestedWith !== WEB_CLIENT_VALUE) {
        throw new ForbiddenException('Missing required x-requested-with header for cookie-authenticated request');
      }
    }

    const payload = await this.tokens.verifyAccessToken(token);
    const session = await this.prisma.session.findUnique({ where: { id: payload.sid } });
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now() || session.userId !== payload.sub) {
      throw new UnauthorizedException('Session is no longer valid');
    }

    const user = await this.prisma.user.findFirst({
      where: { id: payload.sub, deletedAt: null },
      include: { tenant: true },
    });
    if (!user || user.status !== 'ACTIVE') throw new UnauthorizedException('Account is not active');
    if (user.tenantId && user.tenant) {
      if (user.tenant.deletedAt) throw new UnauthorizedException('Business account not found');
      if (user.tenant.status !== 'ACTIVE') throw new ForbiddenException('Business account is suspended');
    }

    const { roles, permissions } = await this.rbac.getEffectivePermissions(user.id);
    const authUser: AuthUser = {
      userId: user.id,
      tenantId: user.tenantId,
      sessionId: session.id,
      familyId: session.familyId,
      isPlatformAdmin: user.isPlatformAdmin,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      roles,
      permissions,
      authSource: source,
      branchId: null,
    };
    req.user = authUser;
    return true;
  }

  private extractToken(req: AuthenticatedRequest): { token: string | null; source: 'bearer' | 'cookie' } {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) return { token: header.slice(7).trim(), source: 'bearer' };
    const cookies = parseCookies(req.headers.cookie);
    if (cookies[ACCESS_COOKIE]) return { token: cookies[ACCESS_COOKIE], source: 'cookie' };
    return { token: null, source: 'bearer' };
  }
}

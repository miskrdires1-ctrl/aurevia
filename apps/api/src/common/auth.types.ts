import { ForbiddenException, SetMetadata, createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

export interface AuthUser {
  userId: string;
  tenantId: string | null;
  sessionId: string;
  familyId: string;
  isPlatformAdmin: boolean;
  email: string;
  firstName: string;
  lastName: string;
  roles: string[];
  permissions: string[];
  authSource: 'bearer' | 'cookie';
  // optional branch scope carried by the access token
  branchId: string | null;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

export const IS_PUBLIC_KEY = 'aurevia:isPublic';
export const PERMISSIONS_KEY = 'aurevia:permissions';
export const PLATFORM_ADMIN_KEY = 'aurevia:platformAdmin';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const RequirePermissions = (...permissions: string[]) => SetMetadata(PERMISSIONS_KEY, permissions);
export const PlatformAdminOnly = () => SetMetadata(PLATFORM_ADMIN_KEY, true);

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!req.user) throw new ForbiddenException('Authentication required');
  return req.user;
});

export const CurrentTenant = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!req.user?.tenantId) throw new ForbiddenException('This endpoint requires a business account session');
  return req.user.tenantId;
});

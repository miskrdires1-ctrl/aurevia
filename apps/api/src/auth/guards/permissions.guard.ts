import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AuthenticatedRequest,
  IS_PUBLIC_KEY,
  PERMISSIONS_KEY,
  PLATFORM_ADMIN_KEY,
} from '../../common/auth.types';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = req.user;
    if (!user) throw new UnauthorizedException('Authentication required');

    const platformOnly = this.reflector.getAllAndOverride<boolean>(PLATFORM_ADMIN_KEY, targets);
    if (platformOnly && !user.isPlatformAdmin) {
      throw new ForbiddenException('Platform administrator access required');
    }

    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, targets);
    if (required?.length) {
      if (user.isPlatformAdmin) return true;
      const missing = required.filter((perm) => !user.permissions.includes(perm));
      if (missing.length) {
        throw new ForbiddenException(`Missing permission: ${missing.join(', ')}`);
      }
    }
    return true;
  }
}

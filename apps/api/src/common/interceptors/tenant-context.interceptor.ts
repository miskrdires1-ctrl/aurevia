import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { AuthenticatedRequest } from '../auth.types';
import { prismaContext } from '../../prisma/prisma.service';

/**
 * After the auth guards have populated `req.user`, run the whole request handler
 * inside the caller's database visibility context (tenant or platform admin).
 * Public routes (no user) run without context; their services set it explicitly.
 */
@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = req.user;
    if (!user) return next.handle();

    const ctx = { tenantId: user.tenantId, platform: user.isPlatformAdmin };
    return new Observable((subscriber) => {
      let inner: { unsubscribe: () => void } | undefined;
      prismaContext.run(ctx, () => {
        inner = next.handle().subscribe({
          next: (value) => subscriber.next(value),
          error: (err) => subscriber.error(err),
          complete: () => subscriber.complete(),
        });
      });
      return () => inner?.unsubscribe();
    });
  }
}

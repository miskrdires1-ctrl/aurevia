import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Request-scoped database visibility context.
 *  - tenant requests:  { tenantId, platform: false }  → PostgreSQL RLS limits rows to that tenant
 *  - platform admins:  { tenantId: user.tenantId, platform: true } → full platform visibility
 *  - guests / auth:    set explicitly by the service after resolving a QR token or system lookup
 *
 * The context is applied to the database connection with transaction-local GUCs
 * (`app.tenant_id`, `app.platform`), so it never leaks through the connection pool.
 */
export interface PrismaRequestContext {
  tenantId: string | null;
  platform: boolean;
}

export const prismaContext = new AsyncLocalStorage<PrismaRequestContext>();

const OWN_PROPS = new Set<PropertyKey>(['onModuleInit', 'onModuleDestroy', 'ping', 'runAsSystem', 'runWithTenant']);

async function applyContext(tx: Prisma.TransactionClient, ctx: PrismaRequestContext): Promise<void> {
  await tx.$executeRawUnsafe(
    `SELECT set_config('app.tenant_id', $1, true), set_config('app.platform', $2, true)`,
    ctx.tenantId ?? '',
    ctx.platform ? 'true' : 'false',
  );
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly extendedClient: PrismaClient;

  constructor() {
    super({
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
    const base = this;

    // Every model operation and interactive transaction runs inside a short transaction
    // whose local GUCs carry the request context, so RLS applies even for single queries.
    const extended = this.$extends({
      query: {
        $allModels: {
          async $allOperations({ model, operation, args, query }) {
            const ctx = prismaContext.getStore();
            if (!ctx) return query(args);
            const delegate = model.charAt(0).toLowerCase() + model.slice(1);
            return base.$transaction(async (tx) => {
              await applyContext(tx, ctx);
              return (tx as unknown as Record<string, Record<string, (a: unknown) => Promise<unknown>>>)[delegate][operation](args);
            });
          },
        },
      },
      client: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        async $transaction(arg: any, options?: any) {
          const ctx = prismaContext.getStore();
          if (ctx) {
            if (typeof arg === 'function') {
              return base.$transaction(async (tx) => {
                await applyContext(tx, ctx);
                return arg(tx);
              }, options);
            }
            // Batch form: the individual promises are already context-scoped.
            if (Array.isArray(arg)) return Promise.all(arg);
          }
          return (base as unknown as { $transaction: (...a: unknown[]) => Promise<unknown> }).$transaction(arg, options);
        },
      },
    });

    this.extendedClient = extended as unknown as PrismaClient;

    // The injected instance is a proxy: our own helpers run on the real instance,
    // everything else (model delegates, $transaction, $queryRaw...) goes to the extended client.
    return new Proxy(this, {
      get(target, prop, receiver) {
        if (typeof prop === 'symbol' || OWN_PROPS.has(prop)) {
          return Reflect.get(target, prop, receiver);
        }
        const value = (target.extendedClient as unknown as Record<PropertyKey, unknown>)[prop];
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target.extendedClient) : value;
      },
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async ping(): Promise<boolean> {
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  /** Run `fn` with platform-wide visibility (auth lookups, guards, platform console, token resolution). */
  runAsSystem<T>(fn: () => Promise<T>): Promise<T> {
    // The async wrapper keeps the context active while fn's returned thenable (e.g. a lazy
    // PrismaPromise) is adopted and dispatched.
    return prismaContext.run({ tenantId: null, platform: true }, async () => fn());
  }

  /** Run `fn` scoped to a single tenant (guest endpoints after resolving a QR token). */
  runWithTenant<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    return prismaContext.run({ tenantId, platform: false }, async () => fn());
  }
}

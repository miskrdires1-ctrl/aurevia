import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, registerBusiness, RegisteredBusiness } from './utils';

type Tx = Prisma.TransactionClient;

/**
 * Verifies defense-in-depth at the database level by switching to the non-superuser
 * `aurevia_app` role (the role the API uses in production) inside a transaction.
 */
describe('PostgreSQL RLS, constraints and append-only guards (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: RegisteredBusiness;
  let tenantB: RegisteredBusiness;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    tenantA = await registerBusiness(app, { planCode: 'PROFESSIONAL' });
    tenantB = await registerBusiness(app, { planCode: 'PROFESSIONAL' });
  });
  afterAll(async () => {
    await app.close();
  });

  async function withAppRole<T>(tenantId: string | null, fn: (tx: Tx) => Promise<T>, opts: { platform?: boolean } = {}): Promise<T> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL ROLE aurevia_app');
      await tx.$queryRawUnsafe(`SELECT set_config('app.tenant_id', $1, true)`, tenantId ?? '');
      await tx.$queryRawUnsafe(`SELECT set_config('app.platform', $1, true)`, opts.platform ? 'true' : 'false');
      return fn(tx);
    });
  }

  it('runs as a non-superuser, non-bypass role in production (aurevia_app)', async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>>(
      `SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'aurevia_app'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].rolsuper).toBe(false);
    expect(rows[0].rolbypassrls).toBe(false);
  });

  it('returns only the rows of the tenant set in the session context', async () => {
    const rowsA = await withAppRole(tenantA.tenantId, (tx) => tx.$queryRawUnsafe<Array<{ id: string; tenantId: string }>>(`SELECT "id", "tenantId" FROM branches`));
    expect(rowsA.length).toBeGreaterThanOrEqual(1);
    expect(rowsA.every((r) => r.tenantId === tenantA.tenantId)).toBe(true);

    const rowsB = await withAppRole(tenantB.tenantId, (tx) => tx.$queryRawUnsafe<Array<{ id: string; tenantId: string }>>(`SELECT "id", "tenantId" FROM branches`));
    expect(rowsB.length).toBeGreaterThanOrEqual(1);
    expect(rowsB.every((r) => r.tenantId === tenantB.tenantId)).toBe(true);
    expect(rowsA.some((r) => rowsB.some((b) => b.id === r.id))).toBe(false);
  });

  it('returns no tenant rows when no tenant context is set, and everything in platform context', async () => {
    const none = await withAppRole(null, async (tx) => {
      const a = await tx.$queryRawUnsafe<Array<{ count: number }>>(`SELECT count(*)::int AS count FROM branches`);
      const b = await tx.$queryRawUnsafe<Array<{ count: number }>>(`SELECT count(*)::int AS count FROM users WHERE "tenantId" IS NOT NULL`);
      const c = await tx.$queryRawUnsafe<Array<{ count: number }>>(`SELECT count(*)::int AS count FROM orders`);
      return { branches: a[0].count, users: b[0].count, orders: c[0].count };
    });
    expect(none.branches).toBe(0);
    expect(none.users).toBe(0);
    expect(none.orders).toBe(0);

    const platform = await withAppRole(null, (tx) => tx.$queryRawUnsafe<Array<{ count: number }>>(`SELECT count(*)::int AS count FROM branches`), { platform: true });
    expect(platform[0].count).toBeGreaterThanOrEqual(2);
  });

  it('blocks cross-tenant writes via WITH CHECK while allowing the caller tenant', async () => {
    const now = new Date();
    await expect(
      withAppRole(tenantA.tenantId, (tx) =>
        tx.$executeRawUnsafe(
          `INSERT INTO branches ("id", "tenantId", "name", "code", "isActive", "createdAt", "updatedAt") VALUES (gen_random_uuid(), $1::uuid, 'Forged', 'FRG', true, $2::timestamptz, $2::timestamptz)`,
          tenantB.tenantId,
          now,
        ),
      ),
    ).rejects.toThrow(/row-level security/i);

    const inserted = await withAppRole(tenantA.tenantId, (tx) =>
      tx.$queryRawUnsafe<Array<{ id: string }>>(
        `INSERT INTO branches ("id", "tenantId", "name", "code", "isActive", "createdAt", "updatedAt") VALUES (gen_random_uuid(), $1::uuid, 'RLS Own Branch', 'RLS1', true, $2::timestamptz, $2::timestamptz) RETURNING "id"`,
        tenantA.tenantId,
        now,
      ),
    );
    expect(inserted).toHaveLength(1);

    // Updating another tenant's row affects zero rows because it is invisible.
    const now2 = new Date();
    await withAppRole(tenantB.tenantId, async (tx) => {
      const updated = await tx.$executeRawUnsafe(`UPDATE branches SET "name" = 'Stolen' WHERE "id" = $1::uuid`, inserted[0].id);
      expect(updated).toBe(0);
    });
  });

  it('keeps append-only ledgers immutable even for the table owner connection', async () => {
    const audit = await prisma.auditLog.create({
      data: { tenantId: tenantA.tenantId, action: 'test.append_only_probe', entityType: 'Test', entityId: 'probe' },
    });
    await expect(prisma.$executeRawUnsafe(`UPDATE audit_logs SET action = 'tampered' WHERE id = $1::uuid`, audit.id)).rejects.toThrow(/append-only/i);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM audit_logs WHERE id = $1::uuid`, audit.id)).rejects.toThrow(/append-only/i);

    const triggers = await prisma.$queryRawUnsafe<Array<{ tgname: string }>>(
      `SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE '%_append_only' ORDER BY tgname`,
    );
    expect(triggers.map((t) => t.tgname)).toEqual([
      'audit_logs_append_only',
      'financial_transactions_append_only',
      'order_status_history_append_only',
      'receipts_append_only',
      'stock_movements_append_only',
    ]);
  });

  it('enforces the money and quantity check constraints at the database level', async () => {
    // Negative order totals are rejected by CHECK constraints.
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO orders ("id", "tenantId", "branchId", "orderNumber", "sequenceNo", "type", "source", "status", "subtotalMinor", "discountMinor", "serviceChargeMinor", "taxMinor", "totalMinor", "paidMinor", "refundedMinor", "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 'BAD-1', 999999, 'DINE_IN', 'WAITER', 'PENDING', -100, 0, 0, 0, -100, 0, 0, now(), now())`,
        tenantA.tenantId,
        tenantA.branchId,
      ),
    ).rejects.toThrow();

    // Discounts larger than the subtotal are rejected.
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO orders ("id", "tenantId", "branchId", "orderNumber", "sequenceNo", "type", "source", "status", "subtotalMinor", "discountMinor", "serviceChargeMinor", "taxMinor", "totalMinor", "paidMinor", "refundedMinor", "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 'BAD-2', 999998, 'DINE_IN', 'WAITER', 'PENDING', 100, 500, 0, 0, 100, 0, 0, now(), now())`,
        tenantA.tenantId,
        tenantA.branchId,
      ),
    ).rejects.toThrow();

    // Stock balances can never go negative.
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO stock_balances ("id", "tenantId", "locationId", "ingredientId", "quantity", "updatedAt")
         VALUES (gen_random_uuid(), $1::uuid, gen_random_uuid(), gen_random_uuid(), -1, now())`,
        tenantA.tenantId,
      ),
    ).rejects.toThrow();
  });
});

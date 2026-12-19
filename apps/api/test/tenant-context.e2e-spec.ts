import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { API, bearer, createStaffUser, login, registerBusiness, RegisteredBusiness } from './utils';
import { createTestApp } from './utils';

/**
 * Runs the whole API against the non-superuser `aurevia_app` role so every query is subject
 * to PostgreSQL Row-Level Security, proving the request-scoped tenant context works in practice.
 */
describe('Tenant isolation through the API as the RLS-enforced role (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: RegisteredBusiness;
  let tenantB: RegisteredBusiness;
  const originalUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    const roleUrl = originalUrl!.replace('postgres:postgres@', 'aurevia_app:aurevia_e2e_role@');
    const admin = new PrismaService();
    // Test database only: the role is NOLOGIN by default; enable login with a throw-away password.
    await admin.$executeRawUnsafe(`ALTER ROLE aurevia_app LOGIN PASSWORD 'aurevia_e2e_role'`);
    await admin.$disconnect();

    process.env.DATABASE_URL = roleUrl;
    app = await createTestApp();
    prisma = app.get(PrismaService);
    tenantA = await registerBusiness(app, { planCode: 'PROFESSIONAL' });
    tenantB = await registerBusiness(app, { planCode: 'PROFESSIONAL' });
  });

  afterAll(async () => {
    await app.close();
    process.env.DATABASE_URL = originalUrl;
  });

  it('sees nothing without a request context, and only the tenant rows inside one', async () => {
    const withoutContext = await prisma.branch.count();
    expect(withoutContext).toBe(0);

    const scoped = await prisma.runWithTenant(tenantA.tenantId, async () => {
      const rows = await prisma.branch.findMany({ select: { tenantId: true } });
      return rows;
    });
    expect(scoped.length).toBe(1);
    expect(scoped.every((b) => b.tenantId === tenantA.tenantId)).toBe(true);
  });

  it('lets a newly registered owner list and create branches (registration + read/write through RLS)', async () => {
    const list = await request(app.getHttpServer()).get(`${API}/branches`).set(bearer(tenantA.accessToken));
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);

    const created = await request(app.getHttpServer())
      .post(`${API}/branches`)
      .set(bearer(tenantA.accessToken))
      .send({ name: 'Kazanchis', code: 'KAZ' });
    expect(created.status).toBe(201);
    expect(created.body.tenantId).toBe(tenantA.tenantId);
  });

  it('isolates tenants across users, branches and staff creation', async () => {
    const staff = await createStaffUser(app, tenantA.accessToken, ['WAITER']);
    const me = await login(app, staff.email, staff.password);
    const meRes = await request(app.getHttpServer()).get(`${API}/auth/me`).set(bearer(me.accessToken));
    expect(meRes.status).toBe(200);
    expect(meRes.body.tenant.id).toBe(tenantA.tenantId);

    const listB = await request(app.getHttpServer()).get(`${API}/users?pageSize=100`).set(bearer(tenantB.accessToken));
    expect(listB.status).toBe(200);
    const usersB = listB.body.rows as Array<{ id: string; email: string }>;
    expect(Array.isArray(usersB)).toBe(true);
    expect(usersB.some((u) => u.id === staff.id)).toBe(false);
    expect(usersB.every((u) => u.email !== tenantA.email)).toBe(true);

    const branchesA = await request(app.getHttpServer()).get(`${API}/branches`).set(bearer(tenantA.accessToken));
    const branchAId = branchesA.body[0].id as string;
    const patchByB = await request(app.getHttpServer()).patch(`${API}/branches/${branchAId}`).set(bearer(tenantB.accessToken)).send({ name: 'Hijacked' });
    expect(patchByB.status).toBe(404);

    const getByB = await request(app.getHttpServer()).get(`${API}/users/${staff.id}`).set(bearer(tenantB.accessToken));
    expect(getByB.status).toBe(404);
  });

  it('denies permissions server-side even when the user is authenticated', async () => {
    const staff = await createStaffUser(app, tenantA.accessToken, ['WAITER']);
    const waiter = await login(app, staff.email, staff.password);
    const attempt = await request(app.getHttpServer())
      .post(`${API}/branches`)
      .set(bearer(waiter.accessToken))
      .send({ name: 'Nope', code: 'NOPE' });
    expect(attempt.status).toBe(403);
  });

  it('serves the platform console with platform-wide visibility', async () => {
    const platform = await login(app, process.env.SEED_PLATFORM_EMAIL ?? 'admin@aurevia.app', process.env.SEED_PLATFORM_PASSWORD ?? 'ChangeMe_Admin_123!');
    const overview = await request(app.getHttpServer()).get(`${API}/platform/overview`).set(bearer(platform.accessToken));
    expect(overview.status).toBe(200);
    expect(overview.body.tenants.total).toBeGreaterThanOrEqual(3);

    const tenants = await request(app.getHttpServer()).get(`${API}/platform/tenants?search=${encodeURIComponent(tenantB.tenantSlug)}`).set(bearer(platform.accessToken));
    expect(tenants.status).toBe(200);
    expect((tenants.body.rows as Array<{ id: string }>).some((t) => t.id === tenantB.tenantId)).toBe(true);
  });
});

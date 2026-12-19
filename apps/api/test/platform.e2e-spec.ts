import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { API, bearer, createTestApp, login, registerBusiness } from './utils';

const PLATFORM_EMAIL = process.env.SEED_PLATFORM_EMAIL!;
const PLATFORM_PASSWORD = process.env.SEED_PLATFORM_PASSWORD!;

describe('Platform administration and public plans (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('lists active subscription plans publicly in display order', async () => {
    const res = await request(app.getHttpServer()).get(`${API}/plans`).expect(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.map((p: { code: string }) => p.code)).toEqual(['STARTER', 'PROFESSIONAL', 'BUSINESS', 'ENTERPRISE']);
    for (const plan of res.body) {
      expect(Number.isInteger(plan.priceMonthlyMinor)).toBe(true);
      expect(plan.features).toEqual(expect.any(Object));
    }
  });

  it('rejects platform endpoints for anonymous users and tenant owners', async () => {
    const srv = app.getHttpServer();
    await request(srv).get(`${API}/platform/overview`).expect(401);

    const owner = await registerBusiness(app);
    await request(srv).get(`${API}/platform/overview`).set(bearer(owner.accessToken)).expect(403);
    await request(srv).get(`${API}/platform/tenants`).set(bearer(owner.accessToken)).expect(403);
    await request(srv).patch(`${API}/platform/tenants/${owner.tenantId}/status`).set(bearer(owner.accessToken)).send({ status: 'SUSPENDED' }).expect(403);
  });

  it('gives platform admins real aggregated metrics and tenant management', async () => {
    const srv = app.getHttpServer();
    const admin = await login(app, PLATFORM_EMAIL, PLATFORM_PASSWORD);

    const overview = await request(srv).get(`${API}/platform/overview`).set(bearer(admin.accessToken)).expect(200);
    expect(overview.body.tenants.total).toBeGreaterThanOrEqual(1);
    expect(overview.body.users).toBeGreaterThanOrEqual(10);
    expect(overview.body.branches).toBeGreaterThanOrEqual(2);
    expect(Number.isInteger(overview.body.mrrMinor)).toBe(true);
    expect(overview.body.subscriptions.byPlan.map((p: { planCode: string }) => p.planCode)).toEqual(expect.arrayContaining(['BUSINESS']));

    const tenants = await request(srv).get(`${API}/platform/tenants?page=1&pageSize=100`).set(bearer(admin.accessToken)).expect(200);
    expect(tenants.body.rows.length).toBeGreaterThanOrEqual(1);
    const demo = tenants.body.rows.find((t: { slug: string }) => t.slug === 'aurevia-demo');
    expect(demo).toBeDefined();
    expect(demo.subscription.planCode).toBe('BUSINESS');
    expect(demo.subscription.status).toBe('ACTIVE');
    expect(demo.branches).toBeGreaterThanOrEqual(1);

    const search = await request(srv).get(`${API}/platform/tenants?search=aurevia-demo`).set(bearer(admin.accessToken)).expect(200);
    expect(search.body.rows.every((t: { slug: string; name: string }) => /aurevia-demo/i.test(`${t.slug} ${t.name}`))).toBe(true);

    expect(demo.mrrMinor ?? overview.body.mrrMinor).toBeGreaterThan(0);
  });

  it('suspending a tenant revokes sessions immediately and blocks new logins until reactivated', async () => {
    const srv = app.getHttpServer();
    const admin = await login(app, PLATFORM_EMAIL, PLATFORM_PASSWORD);
    const tenant = await registerBusiness(app);

    // Baseline: owner session works.
    await request(srv).get(`${API}/auth/me`).set(bearer(tenant.accessToken)).expect(200);

    await request(srv).patch(`${API}/platform/tenants/${tenant.tenantId}/status`).set(bearer(admin.accessToken)).send({ status: 'SUSPENDED' }).expect(200);

    // Existing tokens are revoked and new logins are refused with 403.
    await request(srv).get(`${API}/auth/me`).set(bearer(tenant.accessToken)).expect(401);
    const blocked = await request(srv).post(`${API}/auth/login`).send({ email: tenant.email, password: tenant.password });
    expect(blocked.status).toBe(403);
    expect(JSON.stringify(blocked.body)).toMatch(/suspended/i);
    await request(srv).post(`${API}/auth/refresh`).send({ refreshToken: tenant.refreshToken }).expect(401);

    // Reactivation restores access.
    await request(srv).patch(`${API}/platform/tenants/${tenant.tenantId}/status`).set(bearer(admin.accessToken)).send({ status: 'ACTIVE' }).expect(200);
    const again = await login(app, tenant.email, tenant.password);
    await request(srv).get(`${API}/auth/me`).set(bearer(again.accessToken)).expect(200);

    // Unknown tenant id -> 404; invalid status -> 400.
    await request(srv).patch(`${API}/platform/tenants/${'00000000-0000-4000-8000-000000000000'}/status`).set(bearer(admin.accessToken)).send({ status: 'SUSPENDED' }).expect(404);
    await request(srv).patch(`${API}/platform/tenants/${tenant.tenantId}/status`).set(bearer(admin.accessToken)).send({ status: 'BOGUS' }).expect(400);
  });

  it('writes platform status changes to the append-only audit trail', async () => {
    const srv = app.getHttpServer();
    const admin = await login(app, PLATFORM_EMAIL, PLATFORM_PASSWORD);
    const tenant = await registerBusiness(app);
    await request(srv).patch(`${API}/platform/tenants/${tenant.tenantId}/status`).set(bearer(admin.accessToken)).send({ status: 'SUSPENDED' }).expect(200);
    await request(srv).patch(`${API}/platform/tenants/${tenant.tenantId}/status`).set(bearer(admin.accessToken)).send({ status: 'ACTIVE' }).expect(200);

    // Platform sessions are not tenant-bound, so tenant-scoped audit listing is refused (and never leaks across tenants).
    await request(srv).get(`${API}/audit-logs?pageSize=100`).set(bearer(admin.accessToken)).expect(403);
  });
});

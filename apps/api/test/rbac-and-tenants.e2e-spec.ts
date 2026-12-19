import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { API, bearer, createStaffUser, createTestApp, login, registerBusiness } from './utils';

describe('RBAC, plan limits and tenant isolation (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('enforces permissions on the backend and re-evaluates role changes immediately', async () => {
    const owner = await registerBusiness(app, { planCode: 'PROFESSIONAL' });
    const srv = app.getHttpServer();
    const waiter = await createStaffUser(app, owner.accessToken, ['WAITER', 'KITCHEN_STAFF']);

    // Waiter logs in with the same permissions the server derives on every request.
    const session = await login(app, waiter.email, waiter.password);
    const me = await request(srv).get(`${API}/auth/me`).set(bearer(session.accessToken)).expect(200);
    expect(me.body.roles).toEqual(expect.arrayContaining(['WAITER', 'KITCHEN_STAFF']));
    expect(me.body.permissions).toContain('orders:read');
    expect(me.body.permissions).not.toContain('users:read');
    expect(me.body.permissions).not.toContain('branches:read');

    // Staff administration is denied even though the client knows the endpoints.
    await request(srv).get(`${API}/users`).set(bearer(session.accessToken)).expect(403);
    await request(srv)
      .post(`${API}/users`)
      .set(bearer(session.accessToken))
      .send({ email: 'x@test.aurevia.app', firstName: 'X', lastName: 'Y', password: 'StrongPass_123' })
      .expect(403);
    await request(srv).get(`${API}/branches`).set(bearer(session.accessToken)).expect(403);
    await request(srv).get(`${API}/roles`).set(bearer(session.accessToken)).expect(403);
    await request(srv).get(`${API}/tenants/current`).set(bearer(session.accessToken)).expect(403);
    await request(srv).get(`${API}/platform/overview`).set(bearer(session.accessToken)).expect(403);

    // Owner grants branches:read to the WAITER role -> effective immediately, same access token.
    const rolesRes = await request(srv).get(`${API}/roles`).set(bearer(owner.accessToken)).expect(200);
    const roles = rolesRes.body.data ?? rolesRes.body;
    const waiterRole = roles.find((r: { code: string }) => r.code === 'WAITER');
    expect(waiterRole).toBeDefined();

    await request(srv)
      .patch(`${API}/roles/${waiterRole.id}/permissions`)
      .set(bearer(owner.accessToken))
      .send({ permissionCodes: ['branches:read', 'orders:read'] })
      .expect(200);
    await request(srv).get(`${API}/branches`).set(bearer(session.accessToken)).expect(200);

    await request(srv)
      .patch(`${API}/roles/${waiterRole.id}/permissions`)
      .set(bearer(owner.accessToken))
      .send({ permissionCodes: ['orders:read'] })
      .expect(200);
    await request(srv).get(`${API}/branches`).set(bearer(session.accessToken)).expect(403);
  });

  it('protects the owner role and blocks privilege escalation through role assignment', async () => {
    const owner = await registerBusiness(app);
    const srv = app.getHttpServer();
    const roles = (await request(srv).get(`${API}/roles`).set(bearer(owner.accessToken)).expect(200)).body;
    const list = roles.data ?? roles;
    const ownerRole = list.find((r: { code: string }) => r.code === 'BUSINESS_OWNER');
    const manager = await createStaffUser(app, owner.accessToken, ['GENERAL_MANAGER']);

    // The BUSINESS_OWNER role permissions are immutable.
    await request(srv)
      .patch(`${API}/roles/${ownerRole.id}/permissions`)
      .set(bearer(owner.accessToken))
      .send({ permissionCodes: ['branches:read'] })
      .expect(400);

    // A GENERAL_MANAGER cannot assign the owner role or change roles at all.
    const managerSession = await login(app, manager.email, manager.password);
    await request(srv)
      .put(`${API}/users/${manager.id}/roles`)
      .set(bearer(managerSession.accessToken))
      .send({ roleCodes: ['BUSINESS_OWNER'] })
      .expect(403);

    // Even the owner cannot strip their own roles.
    await request(srv).put(`${API}/users/${owner.userId}/roles`).set(bearer(owner.accessToken)).send({ roleCodes: ['WAITER'] }).expect(400);

    // Unknown permission codes are rejected.
    const waiterRole = list.find((r: { code: string }) => r.code === 'WAITER');
    await request(srv)
      .patch(`${API}/roles/${waiterRole.id}/permissions`)
      .set(bearer(owner.accessToken))
      .send({ permissionCodes: ['definitely:not_a_permission'] })
      .expect(400);
  });

  it('enforces subscription plan limits on branches and users', async () => {
    const starter = await registerBusiness(app, { planCode: 'STARTER', branchName: 'Only Branch' });
    const srv = app.getHttpServer();

    // STARTER allows a single branch.
    const second = await request(srv).post(`${API}/branches`).set(bearer(starter.accessToken)).send({ name: 'Second', code: 'BR2' });
    expect(second.status).toBe(403);
    expect(JSON.stringify(second.body)).toMatch(/plan|limit/i);

    // Duplicate code on an allowed code path is a conflict (BUSINESS plan allows 5 branches).
    const pro = await registerBusiness(app, { planCode: 'BUSINESS' });
    await request(srv).post(`${API}/branches`).set(bearer(pro.accessToken)).send({ name: 'Branch Two', code: 'BR2' }).expect(201);
    const dup = await request(srv).post(`${API}/branches`).set(bearer(pro.accessToken)).send({ name: 'Branch Two bis', code: 'BR2' });
    expect(dup.status).toBe(409);

    // You cannot delete the last remaining branch.
    const proBranches = (await request(srv).get(`${API}/branches`).set(bearer(pro.accessToken)).expect(200)).body;
    const proList = proBranches.data ?? proBranches;
    expect(proList.length).toBe(2);
    const main = proList.find((b: { code: string }) => b.code === 'MAIN');
    const br2 = proList.find((b: { code: string }) => b.code === 'BR2');
    await request(srv).delete(`${API}/branches/${br2.id}`).set(bearer(pro.accessToken)).expect(200);
    await request(srv).delete(`${API}/branches/${main.id}`).set(bearer(pro.accessToken)).expect(400);
  });

  it('prevents cross-tenant reads and writes (tenant id is never taken from the client)', async () => {
    const tenantA = await registerBusiness(app, { planCode: 'PROFESSIONAL' });
    const tenantB = await registerBusiness(app, { planCode: 'PROFESSIONAL' });
    const srv = app.getHttpServer();

    const createdBranch = await request(srv).post(`${API}/branches`).set(bearer(tenantA.accessToken)).send({ name: 'A Branch', code: 'ABR' }).expect(201);

    // B only ever sees its own branch.
    const bBranches = (await request(srv).get(`${API}/branches`).set(bearer(tenantB.accessToken)).expect(200)).body;
    const bList = bBranches.data ?? bBranches;
    expect(bList.length).toBe(1);
    expect(bList[0].code).toBe('MAIN');
    expect(bList[0].tenantId).toBe(tenantB.tenantId);

    // B cannot touch A's branch, even though it knows the id.
    await request(srv).patch(`${API}/branches/${createdBranch.body.id}`).set(bearer(tenantB.accessToken)).send({ name: 'Hijacked' }).expect(404);
    await request(srv).delete(`${API}/branches/${createdBranch.body.id}`).set(bearer(tenantB.accessToken)).expect(404);

    // B cannot read or modify A's users or roles.
    const aUsers = (await request(srv).get(`${API}/users`).set(bearer(tenantA.accessToken)).expect(200)).body;
    const aUserList = aUsers.rows ?? aUsers.data ?? aUsers;
    expect(aUserList.every((u: { tenantId: string }) => u.tenantId === tenantA.tenantId)).toBe(true);
    const bUsers = (await request(srv).get(`${API}/users`).set(bearer(tenantB.accessToken)).expect(200)).body;
    const bUserList = bUsers.rows ?? bUsers.data ?? bUsers;
    expect(bUserList.every((u: { tenantId: string }) => u.tenantId === tenantB.tenantId)).toBe(true);

    await request(srv).get(`${API}/users/${tenantA.userId}`).set(bearer(tenantB.accessToken)).expect(404);
    await request(srv).patch(`${API}/users/${tenantA.userId}`).set(bearer(tenantB.accessToken)).send({ firstName: 'Hacked' }).expect(404);
    await request(srv).post(`${API}/users/${tenantA.userId}/reset-password`).set(bearer(tenantB.accessToken)).send({ newPassword: 'NewStrongPass_123' }).expect(404);
    await request(srv).put(`${API}/users/${tenantA.userId}/roles`).set(bearer(tenantB.accessToken)).send({ roleCodes: ['WAITER'] }).expect(404);

    const aRoles = (await request(srv).get(`${API}/roles`).set(bearer(tenantA.accessToken)).expect(200)).body;
    const aRoleList = aRoles.data ?? aRoles;
    const bRoles = (await request(srv).get(`${API}/roles`).set(bearer(tenantB.accessToken)).expect(200)).body;
    const bRoleList = bRoles.data ?? bRoles;
    const aRoleIds = new Set(aRoleList.map((r: { id: string }) => r.id));
    expect(bRoleList.some((r: { id: string }) => aRoleIds.has(r.id))).toBe(false);
    expect(aRoleList.length).toBeGreaterThan(0);
    const aWaiter = aRoleList.find((r: { code: string }) => r.code === 'WAITER');
    await request(srv).patch(`${API}/roles/${aWaiter.id}/permissions`).set(bearer(tenantB.accessToken)).send({ permissionCodes: [] }).expect(404);

    // A client-supplied tenantId in a payload is rejected outright (whitelist) and never trusted.
    const injected = await request(srv)
      .post(`${API}/branches`)
      .set(bearer(tenantB.accessToken))
      .send({ name: 'Injected', code: 'INJ', tenantId: tenantA.tenantId });
    expect(injected.status).toBe(400);

    // Tenant settings updates only affect the caller's own business.
    await request(srv).patch(`${API}/tenants/current`).set(bearer(tenantB.accessToken)).send({ name: 'Tenant B Renamed', taxRateBps: 500 }).expect(200);
    const aCurrent = await request(srv).get(`${API}/tenants/current`).set(bearer(tenantA.accessToken)).expect(200);
    expect(aCurrent.body.id).toBe(tenantA.tenantId);
    expect(aCurrent.body.name).not.toBe('Tenant B Renamed');
    expect(aCurrent.body.taxRateBps).toBe(1500);
    const bCurrent = await request(srv).get(`${API}/tenants/current`).set(bearer(tenantB.accessToken)).expect(200);
    expect(bCurrent.body.name).toBe('Tenant B Renamed');
    expect(bCurrent.body.taxRateBps).toBe(500);
  });

  it('rejects malformed / unauthenticated requests consistently', async () => {
    const srv = app.getHttpServer();
    const anon = await request(srv).get(`${API}/branches`);
    expect(anon.status).toBe(401);
    expect(anon.body).toMatchObject({ statusCode: 401, error: 'Unauthorized' });

    const bogus = await request(srv).get(`${API}/branches`).set(bearer('not-a-jwt'));
    expect(bogus.status).toBe(401);

    const owner = await registerBusiness(app);
    const invalid = await request(srv).post(`${API}/branches`).set(bearer(owner.accessToken)).send({ name: '', code: '!' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.message).toBeDefined();
    expect(invalid.body.path).toBe(`/${API}/branches`.replace('//', '/'));
  });
});

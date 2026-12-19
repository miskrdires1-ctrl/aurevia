import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { API, bearer, createStaffUser, createTestApp, login, registerBusiness, uniqueEmail, uniqueSuffix } from './utils';

describe('Auth, sessions and cookies (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('exposes a public health endpoint with database status', async () => {
    const res = await request(app.getHttpServer()).get(`${API}/health`).expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.db).toBe('up');
  });

  describe('business registration', () => {
    it('creates tenant, owner, trial subscription, default branch and sets httpOnly cookies', async () => {
      const suffix = uniqueSuffix();
      const email = `owner-${suffix}@test.aurevia.app`;
      const res = await request(app.getHttpServer())
        .post(`${API}/auth/register-business`)
        .send({
          businessName: `Aurevia Test Venue ${suffix}`,
          businessType: 'HOTEL_AND_RESTAURANT',
          ownerFirstName: 'Selam',
          ownerLastName: 'Tester',
          email,
          password: 'StrongPass_123',
          planCode: 'PROFESSIONAL',
        })
        .expect(201);

      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(res.body.refreshToken).toEqual(expect.any(String));
      expect(res.body.user.email).toBe(email);
      expect(res.body.user.tenantId).toBe(res.body.tenant.id);
      expect(res.body.branchId).toEqual(expect.any(String));
      expect(res.body.tenant.slug).toMatch(/^aurevia-test-venue-/);

      const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
      const access = cookies.find((c) => c.startsWith('aurevia_access='));
      const refresh = cookies.find((c) => c.startsWith('aurevia_refresh='));
      expect(access).toBeDefined();
      expect(refresh).toBeDefined();
      expect(access).toContain('HttpOnly');
      expect(refresh).toContain('HttpOnly');
      expect(access).toContain('SameSite=Lax');

      const me = await request(app.getHttpServer()).get(`${API}/auth/me`).set(bearer(res.body.accessToken)).expect(200);
      expect(me.body.user.email).toBe(email);
      expect(me.body.tenant.id).toBe(res.body.tenant.id);
      expect(me.body.subscription.status).toBe('TRIALING');
      expect(me.body.subscription.planCode).toBe('PROFESSIONAL');
      expect(me.body.branches).toHaveLength(1);
      expect(me.body.branches[0].code).toBe('MAIN');
      expect(me.body.roles).toContain('BUSINESS_OWNER');
      expect(me.body.permissions).toEqual(expect.arrayContaining(['users:create', 'roles:manage', 'branches:create', 'settings:update']));
    });

    it('rejects duplicate email and weak passwords', async () => {
      const email = uniqueEmail('dup');
      const payload = {
        businessName: `Dup Test ${uniqueSuffix()}`,
        ownerFirstName: 'A',
        ownerLastName: 'B',
        email,
        password: 'StrongPass_123',
      };
      await request(app.getHttpServer()).post(`${API}/auth/register-business`).send(payload).expect(201);
      const dup = await request(app.getHttpServer()).post(`${API}/auth/register-business`).send({ ...payload, businessName: `Other ${uniqueSuffix()}` });
      expect(dup.status).toBe(400);
      expect(JSON.stringify(dup.body)).toMatch(/already exists/i);

      const weak = await request(app.getHttpServer())
        .post(`${API}/auth/register-business`)
        .send({ ...payload, email: uniqueEmail('weak'), password: 'alllowercase1' });
      expect(weak.status).toBe(400);
    });
  });

  describe('refresh rotation and reuse detection', () => {
    it('rotates tokens, invalidates the previous access token, and revokes the family on reuse', async () => {
      const owner = await registerBusiness(app);
      const srv = app.getHttpServer();

      const rotated = await request(srv).post(`${API}/auth/refresh`).send({ refreshToken: owner.refreshToken }).expect(200);
      expect(rotated.body.refreshToken).not.toBe(owner.refreshToken);
      expect(rotated.body.accessToken).not.toBe(owner.accessToken);

      // The access token was bound to the rotated session; it must no longer work.
      await request(srv).get(`${API}/auth/me`).set(bearer(owner.accessToken)).expect(401);
      await request(srv).get(`${API}/auth/me`).set(bearer(rotated.body.accessToken)).expect(200);

      // Replaying the already-rotated refresh token is treated as theft.
      await request(srv).post(`${API}/auth/refresh`).send({ refreshToken: owner.refreshToken }).expect(401);

      // The whole family is now revoked, including the legitimately rotated token.
      await request(srv).post(`${API}/auth/refresh`).send({ refreshToken: rotated.body.refreshToken }).expect(401);
      await request(srv).get(`${API}/auth/me`).set(bearer(rotated.body.accessToken)).expect(401);
    });

    it('accepts the refresh token from the httpOnly cookie', async () => {
      const owner = await registerBusiness(app);
      const srv = app.getHttpServer();
      const res = await request(srv).post(`${API}/auth/refresh`).set('Cookie', [`aurevia_refresh=${owner.refreshToken}`]).send({}).expect(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
    });
  });

  describe('logout and session revocation', () => {
    it('logout revokes only the current session; logout-all revokes every session', async () => {
      const owner = await registerBusiness(app);
      const staff = await createStaffUser(app, owner.accessToken, ['WAITER']);
      const srv = app.getHttpServer();

      const s1 = await login(app, staff.email, staff.password);
      await request(srv).get(`${API}/auth/me`).set(bearer(s1.accessToken)).expect(200);

      await request(srv).post(`${API}/auth/logout`).set(bearer(s1.accessToken)).send({}).expect(200);
      await request(srv).get(`${API}/auth/me`).set(bearer(s1.accessToken)).expect(401);
      await request(srv).post(`${API}/auth/refresh`).send({ refreshToken: s1.refreshToken }).expect(401);

      const s2 = await login(app, staff.email, staff.password);
      const s3 = await login(app, staff.email, staff.password);
      await request(srv).post(`${API}/auth/logout-all`).set(bearer(s2.accessToken)).send({}).expect(200);
      await request(srv).get(`${API}/auth/me`).set(bearer(s2.accessToken)).expect(401);
      await request(srv).get(`${API}/auth/me`).set(bearer(s3.accessToken)).expect(401);
      await request(srv).post(`${API}/auth/refresh`).send({ refreshToken: s3.refreshToken }).expect(401);
    });
  });

  describe('cookie auth and CSRF protection', () => {
    it('authenticates via cookie and requires the custom header on state-changing requests', async () => {
      const owner = await registerBusiness(app);
      const agent = request.agent(app.getHttpServer());
      await agent.post(`${API}/auth/login`).send({ email: owner.email, password: owner.password }).expect(200);

      const me = await agent.get(`${API}/auth/me`).expect(200);
      expect(me.body.user.email).toBe(owner.email);

      // Cookie auth without the required header is rejected for mutations.
      const blocked = await agent.post(`${API}/branches`).send({ name: 'Cookie Branch', code: 'CB1' });
      expect(blocked.status).toBe(403);
      expect(JSON.stringify(blocked.body)).toMatch(/x-requested-with/i);

      const created = await agent
        .post(`${API}/branches`)
        .set('x-requested-with', 'aurevia-web')
        .send({ name: 'Cookie Branch', code: 'CB1' })
        .expect(201);
      expect(created.body.code).toBe('CB1');
      expect(created.body.tenantId).toBe(owner.tenantId);

      await agent.post(`${API}/auth/logout`).set('x-requested-with', 'aurevia-web').send({}).expect(200);
      await agent.get(`${API}/auth/me`).expect(401);
    });
  });
});

describe('Login failure lockout (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('locks the account after repeated bad passwords and rejects even the correct password while locked', async () => {
    const owner = await registerBusiness(app);
    const staff = await createStaffUser(app, owner.accessToken, ['WAITER']);
    const srv = app.getHttpServer();

    for (let i = 0; i < 4; i++) {
      await request(srv).post(`${API}/auth/login`).send({ email: staff.email, password: 'WrongPass_123' }).expect(401);
    }
    // 5th failure trips the lock.
    await request(srv).post(`${API}/auth/login`).send({ email: staff.email, password: 'WrongPass_123' }).expect(401);

    const locked = await request(srv).post(`${API}/auth/login`).send({ email: staff.email, password: staff.password });
    expect(locked.status).toBe(401);
    expect(JSON.stringify(locked.body)).toMatch(/temporarily locked/i);

    const unknown = await request(srv).post(`${API}/auth/login`).send({ email: uniqueEmail('ghost'), password: 'Whatever_123' });
    expect(unknown.status).toBe(401);
    expect(JSON.stringify(unknown.body)).not.toMatch(/temporarily locked/i);
  });
});

import { INestApplication } from '@nestjs/common';
import { ExpressAdapter } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';

export const API = '/api/v1';

export async function createTestApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  // rawBody is required so webhook signature verification can HMAC the untouched payload.
  const app = moduleRef.createNestApplication(new ExpressAdapter(), { rawBody: true });
  configureApp(app);
  await app.init();
  return app;
}

export function uniqueSuffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function uniqueEmail(prefix: string): string {
  return `${prefix}-${uniqueSuffix()}@test.aurevia.app`;
}

export function bearer(token: string): { Authorization: string } {
  return { Authorization: `Bearer ${token}` };
}

export interface RegisteredBusiness {
  email: string;
  password: string;
  accessToken: string;
  refreshToken: string;
  userId: string;
  tenantId: string;
  tenantSlug: string;
  branchId: string;
  branchName: string;
}

export async function registerBusiness(
  app: INestApplication,
  overrides: Partial<{
    businessName: string;
    businessType: string;
    email: string;
    password: string;
    planCode: string;
    branchName: string;
    ownerFirstName: string;
    ownerLastName: string;
  }> = {},
): Promise<RegisteredBusiness> {
  const email = overrides.email ?? uniqueEmail('owner');
  const password = overrides.password ?? 'StrongPass_123';
  const res = await request(app.getHttpServer())
    .post(`${API}/auth/register-business`)
    .send({
      businessName: overrides.businessName ?? `Test Venue ${uniqueSuffix()}`,
      businessType: overrides.businessType ?? 'RESTAURANT',
      ownerFirstName: overrides.ownerFirstName ?? 'Test',
      ownerLastName: overrides.ownerLastName ?? 'Owner',
      email,
      password,
      planCode: overrides.planCode ?? 'PROFESSIONAL',
      branchName: overrides.branchName,
    });
  if (res.status !== 201) {
    throw new Error(`registerBusiness failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
  return {
    email,
    password,
    accessToken: res.body.accessToken,
    refreshToken: res.body.refreshToken,
    userId: res.body.user.id,
    tenantId: res.body.tenant.id,
    tenantSlug: res.body.tenant.slug,
    branchId: res.body.branchId,
    branchName: overrides.branchName ?? 'Main Branch',
  };
}

export async function login(app: INestApplication, email: string, password: string): Promise<{ accessToken: string; refreshToken: string; userId: string }> {
  const res = await request(app.getHttpServer()).post(`${API}/auth/login`).send({ email, password });
  if (res.status !== 200) throw new Error(`login failed (${res.status}): ${JSON.stringify(res.body)}`);
  return { accessToken: res.body.accessToken, refreshToken: res.body.refreshToken, userId: res.body.user.id };
}

export async function createStaffUser(
  app: INestApplication,
  ownerToken: string,
  roleCodes: string[],
  password = 'StaffPass_1234',
): Promise<{ id: string; email: string; password: string }> {
  const email = uniqueEmail('staff');
  const res = await request(app.getHttpServer())
    .post(`${API}/users`)
    .set(bearer(ownerToken))
    .send({ email, firstName: 'Staff', lastName: 'Member', password, roleCodes });
  if (res.status !== 201) throw new Error(`createStaffUser failed (${res.status}): ${JSON.stringify(res.body)}`);
  return { id: res.body.id, email, password };
}

import {
  ALL_PERMISSIONS,
  OWNER_ROLE_CODE,
  PLATFORM_PERMISSIONS,
  TENANT_PERMISSIONS,
  TENANT_PERMISSION_CODES,
  TENANT_ROLE_TEMPLATES,
} from './rbac.constants';

describe('RBAC catalog', () => {
  it('has unique permission codes and non-empty modules/names', () => {
    const codes = ALL_PERMISSIONS.map((p) => p.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const p of ALL_PERMISSIONS) {
      expect(p.module.length).toBeGreaterThan(0);
      expect(p.name.length).toBeGreaterThan(0);
    }
  });

  it('uses module:action permission format', () => {
    for (const p of ALL_PERMISSIONS) expect(p.code).toMatch(/^[a-z_]+:[a-z_]+$/);
  });

  it('keeps tenant and platform permissions disjoint', () => {
    const platform = new Set(PLATFORM_PERMISSIONS.map((p) => p.code));
    for (const code of TENANT_PERMISSION_CODES) expect(platform.has(code)).toBe(false);
  });

  it('defines unique role template codes', () => {
    const codes = TENANT_ROLE_TEMPLATES.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toContain(OWNER_ROLE_CODE);
  });

  it('grants the business owner every tenant permission', () => {
    const owner = TENANT_ROLE_TEMPLATES.find((r) => r.code === OWNER_ROLE_CODE)!;
    expect(owner.permissions).toBe('ALL');
  });

  it('only references existing tenant permissions in role templates', () => {
    const known = new Set(TENANT_PERMISSION_CODES);
    for (const role of TENANT_ROLE_TEMPLATES) {
      if (role.permissions === 'ALL') continue;
      for (const code of role.permissions) expect(known.has(code)).toBe(true);
    }
  });

  it('does not give the GUEST role any backend permissions', () => {
    const guest = TENANT_ROLE_TEMPLATES.find((r) => r.code === 'GUEST')!;
    expect(guest.permissions).toEqual([]);
  });

  it('keeps the waiter role free of administrative permissions', () => {
    const waiter = TENANT_ROLE_TEMPLATES.find((r) => r.code === 'WAITER')!;
    const perms = waiter.permissions as string[];
    expect(perms).not.toContain('users:create');
    expect(perms).not.toContain('finance:manage');
    expect(perms).not.toContain('settings:update');
    expect(perms).not.toContain('roles:manage');
  });

  it('keeps the cashier role free of role management', () => {
    const cashier = TENANT_ROLE_TEMPLATES.find((r) => r.code === 'CASHIER')!;
    const perms = cashier.permissions as string[];
    expect(perms).not.toContain('roles:manage');
    expect(perms).not.toContain('users:assign_role');
    expect(perms).toContain('pos:use');
  });

  it('covers a meaningful permission surface', () => {
    expect(TENANT_PERMISSIONS.length).toBeGreaterThanOrEqual(60);
    expect(PLATFORM_PERMISSIONS.length).toBeGreaterThanOrEqual(5);
  });
});

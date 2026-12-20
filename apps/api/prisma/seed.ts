import 'dotenv/config';
import { BusinessType, PrismaClient, Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { ALL_PERMISSIONS, PLATFORM_PERMISSIONS, PLATFORM_ROLE_CODE, TENANT_PERMISSION_CODES, TENANT_ROLE_TEMPLATES } from '../src/rbac/rbac.constants';

const prisma = new PrismaClient();

const PLANS: Array<{
  code: string;
  name: string;
  description: string;
  priceMonthlyMinor: number;
  trialDays: number;
  features: Record<string, boolean>;
  maxBranches: number | null;
  maxUsers: number | null;
  maxRooms: number | null;
  sortOrder: number;
}> = [
  {
    code: 'STARTER',
    name: 'Starter',
    description: 'Digital menu, QR ordering and the guest experience for a single venue.',
    priceMonthlyMinor: 150_000,
    trialDays: 14,
    features: { qrMenu: true, guestOrdering: true, kitchenDisplay: false, pos: false, hotel: false, housekeeping: false, inventory: false, purchasing: false, employees: false, multiBranch: false, advancedAnalytics: false, aiInsights: false, customIntegrations: false, prioritySupport: false },
    maxBranches: 1,
    maxUsers: 8,
    maxRooms: 0,
    sortOrder: 1,
  },
  {
    code: 'PROFESSIONAL',
    name: 'Professional',
    description: 'Adds kitchen display, POS billing, payment tracking and reporting.',
    priceMonthlyMinor: 350_000,
    trialDays: 14,
    features: { qrMenu: true, guestOrdering: true, kitchenDisplay: true, pos: true, hotel: false, housekeeping: false, inventory: false, purchasing: false, employees: false, multiBranch: false, advancedAnalytics: false, aiInsights: false, customIntegrations: false, prioritySupport: false },
    maxBranches: 2,
    maxUsers: 30,
    maxRooms: 0,
    sortOrder: 2,
  },
  {
    code: 'BUSINESS',
    name: 'Business',
    description: 'Complete hotel & restaurant operations: rooms, reservations, inventory, purchasing, employees and multi-branch.',
    priceMonthlyMinor: 750_000,
    trialDays: 14,
    features: { qrMenu: true, guestOrdering: true, kitchenDisplay: true, pos: true, hotel: true, housekeeping: true, inventory: true, purchasing: true, employees: true, multiBranch: true, advancedAnalytics: true, aiInsights: false, customIntegrations: false, prioritySupport: false },
    maxBranches: 5,
    maxUsers: 100,
    maxRooms: 100,
    sortOrder: 3,
  },
  {
    code: 'ENTERPRISE',
    name: 'Enterprise',
    description: 'Unlimited branches, AI insights, custom integrations, centralized administration and priority support. Custom pricing.',
    priceMonthlyMinor: 0,
    trialDays: 30,
    features: { qrMenu: true, guestOrdering: true, kitchenDisplay: true, pos: true, hotel: true, housekeeping: true, inventory: true, purchasing: true, employees: true, multiBranch: true, advancedAnalytics: true, aiInsights: true, customIntegrations: true, prioritySupport: true },
    maxBranches: null,
    maxUsers: null,
    maxRooms: null,
    sortOrder: 4,
  },
];

async function seedPermissions(): Promise<void> {
  for (const perm of ALL_PERMISSIONS) {
    await prisma.permission.upsert({
      where: { code: perm.code },
      create: { code: perm.code, module: perm.module, name: perm.name, description: perm.description },
      update: { module: perm.module, name: perm.name, description: perm.description },
    });
  }
}

async function seedPlans(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const plan of PLANS) {
    const row = await prisma.subscriptionPlan.upsert({
      where: { code: plan.code },
      create: { ...plan, currency: 'ETB', features: plan.features as Prisma.InputJsonValue, isActive: true },
      update: {
        name: plan.name,
        description: plan.description,
        priceMonthlyMinor: plan.priceMonthlyMinor,
        trialDays: plan.trialDays,
        features: plan.features as Prisma.InputJsonValue,
        maxBranches: plan.maxBranches,
        maxUsers: plan.maxUsers,
        maxRooms: plan.maxRooms,
        sortOrder: plan.sortOrder,
        isActive: true,
      },
    });
    ids.set(plan.code, row.id);
  }
  return ids;
}

async function seedPlatformAdmin(): Promise<void> {
  const email = (process.env.SEED_PLATFORM_EMAIL || 'admin@aurevia.app').toLowerCase();
  const password = process.env.SEED_PLATFORM_PASSWORD || 'ChangeMe_Admin_123!';

  const perms = await prisma.permission.findMany({ where: { code: { in: PLATFORM_PERMISSIONS.map((p) => p.code) } } });
  let role = await prisma.role.findFirst({ where: { tenantId: null, code: PLATFORM_ROLE_CODE } });
  if (!role) {
    role = await prisma.role.create({
      data: { tenantId: null, scope: 'PLATFORM', code: PLATFORM_ROLE_CODE, name: 'Platform Super Administrator', description: 'Full platform administration', isSystem: true },
    });
  }
  await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
  await prisma.rolePermission.createMany({ data: perms.map((p) => ({ roleId: role!.id, permissionId: p.id })) });

  let user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    user = await prisma.user.create({
      data: {
        email,
        passwordHash: await argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 }),
        firstName: 'Platform',
        lastName: 'Administrator',
        isPlatformAdmin: true,
        status: 'ACTIVE',
      },
    });
  } else if (!user.isPlatformAdmin) {
    user = await prisma.user.update({ where: { id: user.id }, data: { isPlatformAdmin: true, status: 'ACTIVE' } });
  }
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: user.id, roleId: role.id } },
    create: { userId: user.id, roleId: role.id },
    update: {},
  });
  console.log(`Platform administrator: ${email}`);
}

async function seedTenantRoles(tenantId: string): Promise<void> {
  const permissions = await prisma.permission.findMany({ where: { code: { in: TENANT_PERMISSION_CODES } } });
  const byCode = new Map(permissions.map((p) => [p.code, p.id]));
  for (const template of TENANT_ROLE_TEMPLATES) {
    const codes = template.permissions === 'ALL' ? TENANT_PERMISSION_CODES : template.permissions;
    const role = await prisma.role.upsert({
      where: { tenantId_code: { tenantId, code: template.code } },
      create: { tenantId, scope: 'TENANT', code: template.code, name: template.name, description: template.description, isSystem: true },
      update: { name: template.name, description: template.description },
    });
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    const links = codes.map((c) => byCode.get(c)).filter((id): id is string => Boolean(id));
    if (links.length) await prisma.rolePermission.createMany({ data: links.map((permissionId) => ({ roleId: role.id, permissionId })) });
  }
}

async function seedUser(tenantId: string, input: { email: string; firstName: string; lastName: string; password: string; roleCodes: string[] }): Promise<{ id: string }> {
  const email = input.email.toLowerCase();
  let user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    user = await prisma.user.create({
      data: {
        tenantId,
        email,
        passwordHash: await argon2.hash(input.password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 }),
        firstName: input.firstName,
        lastName: input.lastName,
        status: 'ACTIVE',
      },
    });
  }
  const roles = await prisma.role.findMany({ where: { tenantId, code: { in: input.roleCodes } } });
  for (const role of roles) {
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: user.id, roleId: role.id } },
      create: { userId: user.id, roleId: role.id },
      update: {},
    });
  }
  return user;
}

async function seedDemoTenant(planIds: Map<string, string>): Promise<void> {
  const slug = 'aurevia-demo';
  let tenant = await prisma.tenant.findUnique({ where: { slug } });
  if (!tenant) {
    tenant = await prisma.tenant.create({
      data: {
        name: 'Aurevia Demo Hotel & Restaurant',
        slug,
        businessType: BusinessType.HOTEL_AND_RESTAURANT,
        status: 'ACTIVE',
        currency: 'ETB',
        timezone: 'Africa/Addis_Ababa',
        locale: 'en',
        taxRateBps: 1500,
        serviceChargeBps: 0,
        phone: '+251 11 555 0100',
        email: 'hello@demo.aurevia.app',
        address: 'Bole Road, Addis Ababa',
      },
    });
  }
  const businessPlanId = planIds.get('BUSINESS')!;
  const existingSub = await prisma.subscription.findFirst({ where: { tenantId: tenant.id } });
  if (!existingSub) {
    const periodEnd = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    await prisma.subscription.create({
      data: { tenantId: tenant.id, planId: businessPlanId, status: 'ACTIVE', currentPeriodEnd: periodEnd },
    });
  }
  await seedTenantRoles(tenant.id);

  const branch = await prisma.branch.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: 'MAIN' } },
    create: { tenantId: tenant.id, name: 'Bole Main', code: 'MAIN', address: 'Bole Road, Addis Ababa', phone: '+251 11 555 0100' },
    update: {},
  });

  const password = 'AureviaDemo#2026';
  const BRANCH_STAFF_EMAILS = new Set([
    'restaurant@demo.aurevia.app',
    'frontdesk@demo.aurevia.app',
    'cashier@demo.aurevia.app',
    'waiter@demo.aurevia.app',
    'kitchen@demo.aurevia.app',
    'housekeeping@demo.aurevia.app',
  ]);
  const staff: Array<[string, string, string, string[]]> = [
    ['owner@demo.aurevia.app', 'Selam', 'Bekele', ['BUSINESS_OWNER']],
    ['gm@demo.aurevia.app', 'Dawit', 'Tesfaye', ['GENERAL_MANAGER']],
    ['restaurant@demo.aurevia.app', 'Hanna', 'Girma', ['RESTAURANT_MANAGER']],
    ['frontdesk@demo.aurevia.app', 'Meron', 'Alemu', ['RECEPTIONIST']],
    ['cashier@demo.aurevia.app', 'Yonas', 'Kebede', ['CASHIER']],
    ['waiter@demo.aurevia.app', 'Abel', 'Tadesse', ['WAITER']],
    ['kitchen@demo.aurevia.app', 'Liya', 'Mekonnen', ['KITCHEN_STAFF']],
    ['housekeeping@demo.aurevia.app', 'Sara', 'Haile', ['HOUSEKEEPING_STAFF']],
    ['inventory@demo.aurevia.app', 'Nahom', 'Assefa', ['INVENTORY_MANAGER']],
    ['finance@demo.aurevia.app', 'Bethlehem', 'Desta', ['ACCOUNTANT']],
  ];
  for (const [email, firstName, lastName, roleCodes] of staff) {
    const user = await seedUser(tenant.id, { email, firstName, lastName, password, roleCodes });
    // Branch-level staff are linked to the main branch so manager KPI views are scoped to their branch.
    if (BRANCH_STAFF_EMAILS.has(email)) {
      const code = `EMP-${email.split('@')[0].toUpperCase()}`;
      await prisma.employee.upsert({
        where: { userId: user.id },
        create: { tenantId: tenant.id, branchId: branch.id, userId: user.id, employeeCode: code, firstName, lastName, email, position: roleCodes[0].replace(/_/g, ' '), hireDate: new Date('2025-01-01') },
        update: { branchId: branch.id },
      });
    }
  }
  await prisma.branch.update({ where: { id: branch.id }, data: { name: branch.name } });
  await seedDemoRestaurant(tenant.id, branch.id);
  await seedDemoFinance(tenant.id, branch.id);
  console.log(`Demo tenant: ${tenant.name} (${tenant.slug}) — staff password: ${password}`);
}

// ── Phase 3: POS & finance demo data (cash register + payment methods) ───────
async function seedDemoFinance(tenantId: string, branchId: string): Promise<void> {
  await prisma.cashRegister.upsert({
    where: { branchId_code: { branchId, code: 'MAIN' } },
    create: { tenantId, branchId, name: 'Main Cashier', code: 'MAIN' },
    update: {},
  });
  const providers: Array<{ code: string; name: string; kind: 'MANUAL' | 'BANK' | 'MOBILE_MONEY' | 'CARD'; isEnabled: boolean; config?: Record<string, unknown> }> = [
    { code: 'CASH', name: 'Cash', kind: 'MANUAL', isEnabled: true },
    {
      code: 'BANK_TRANSFER',
      name: 'Bank transfer',
      kind: 'BANK',
      isEnabled: true,
      config: { bankName: 'Commercial Bank of Ethiopia', accountName: 'AUREVIA Demo Hotel & Restaurant', accountNumber: '1000123456789', instructions: 'Transfer the exact amount to this account, then show the transaction message to your waiter.' },
    },
    {
      code: 'TELEBIRR',
      name: 'Telebirr',
      kind: 'MOBILE_MONEY',
      isEnabled: true,
      config: { accountName: 'AUREVIA Demo Hotel & Restaurant', accountNumber: '0911223344', instructions: 'Send the exact amount to this Telebirr number, then show the confirmation SMS to your waiter.' },
    },
    {
      code: 'CBE_BIRR',
      name: 'CBE Birr',
      kind: 'MOBILE_MONEY',
      isEnabled: true,
      config: { accountName: 'AUREVIA Demo Hotel & Restaurant', accountNumber: '0922334455', instructions: 'Send the exact amount to this CBE Birr number, then show the confirmation SMS to your waiter.' },
    },
    {
      code: 'BOA',
      name: 'Bank of Abyssinia (BOA)',
      kind: 'BANK',
      isEnabled: true,
      config: { bankName: 'Bank of Abyssinia', accountName: 'AUREVIA Demo Hotel & Restaurant', accountNumber: '0041234567890', instructions: 'Transfer the exact amount to this BOA account, then show the transaction message to your waiter.' },
    },
    { code: 'CARD', name: 'Card', kind: 'CARD', isEnabled: false },
  ];
  for (const p of providers) {
    const existing = await prisma.paymentProvider.findFirst({ where: { tenantId, code: p.code } });
    if (existing) {
      // Demo convenience: backfill the demo account number when none is configured yet; never overwrite configured values.
      const cfg = existing.config as Record<string, unknown> | null;
      const hasAccountNumber = Boolean(cfg && typeof cfg.accountNumber === 'string' && cfg.accountNumber.trim());
      if (p.config && !hasAccountNumber) {
        await prisma.paymentProvider.update({ where: { id: existing.id }, data: { config: p.config, isEnabled: p.isEnabled } });
      }
      continue;
    }
    // Card stays disabled until real credentials and a webhook signing secret are configured.
    await prisma.paymentProvider.create({
      data: {
        tenantId,
        code: p.code,
        name: p.name,
        kind: p.kind,
        isEnabled: p.isEnabled,
        isConnected: false,
        config: p.config,
        webhookKey: randomBytes(18).toString('base64url'),
      },
    });
  }
}

// ── Phase 2: restaurant demo data (stations, menu, tables, QR codes) ─────────
async function seedDemoRestaurant(tenantId: string, branchId: string): Promise<void> {
  const stationDefs: Array<[string, string, string]> = [
    ['MAIN', 'Main Kitchen', 'Hot mains, stews and breakfast'],
    ['GRILL', 'Grill', 'Charcoal grill and raw beef specialities'],
    ['COLD', 'Cold Kitchen', 'Salads, cold starters and juices'],
    ['BAR', 'Bar & Coffee', 'Coffee, drinks and bar service'],
  ];
  const stations = new Map<string, string>();
  for (const [code, name] of stationDefs) {
    const station = await prisma.kitchenStation.upsert({
      where: { branchId_code: { branchId, code } },
      create: { tenantId, branchId, code, name },
      update: {},
    });
    stations.set(code, station.id);
  }

  const tableDefs: Array<[string, string, string, number]> = [
    ['T01', 'Table 1', 'Main Hall', 4],
    ['T02', 'Table 2', 'Main Hall', 2],
    ['T03', 'Table 3', 'Main Hall', 4],
    ['T04', 'Table 4', 'Main Hall', 6],
    ['T05', 'Table 5', 'Main Hall', 4],
    ['T06', 'Table 6', 'Terrace', 4],
    ['T07', 'Table 7', 'Terrace', 6],
    ['VIP1', 'VIP Lounge 1', 'VIP Lounge', 10],
  ];
  const tables: Array<{ id: string; code: string; name: string }> = [];
  for (const [code, name, zone, capacity] of tableDefs) {
    const table = await prisma.diningTable.upsert({
      where: { branchId_code: { branchId, code } },
      create: { tenantId, branchId, code, name, zone, capacity },
      update: {},
    });
    tables.push({ id: table.id, code, name });
  }
  for (const table of tables) {
    const active = await prisma.qRCode.count({ where: { tenantId, tableId: table.id, isActive: true, revokedAt: null } });
    if (active === 0) {
      await prisma.qRCode.create({
        data: { tenantId, branchId, token: randomBytes(24).toString('base64url'), targetType: 'TABLE', tableId: table.id, label: table.name },
      });
    }
  }

  const existingMenu = await prisma.menu.findFirst({ where: { tenantId, branchId, deletedAt: null } });
  if (existingMenu) return;

  const menu = await prisma.menu.create({
    data: { tenantId, branchId, name: 'Main Menu', description: 'All-day dining menu for Bole Main', isDefault: true, isActive: true },
  });

  const modifierGroups: Record<string, string> = {};
  const groupDefs: Array<{
    key: string;
    name: string;
    selectionType: 'SINGLE' | 'MULTIPLE';
    isRequired: boolean;
    minSelections: number;
    maxSelections: number;
    sortOrder: number;
    modifiers: Array<[string, number, boolean?]>;
  }> = [
    {
      key: 'portion',
      name: 'Portion',
      selectionType: 'SINGLE',
      isRequired: true,
      minSelections: 1,
      maxSelections: 1,
      sortOrder: 0,
      modifiers: [
        ['Regular', 0, true],
        ['Large', 15000],
      ],
    },
    {
      key: 'spice',
      name: 'Spice level',
      selectionType: 'MULTIPLE',
      isRequired: false,
      minSelections: 0,
      maxSelections: 2,
      sortOrder: 1,
      modifiers: [
        ['Mild', 0],
        ['Medium', 0],
        ['Hot', 0],
        ['Extra berbere', 1000],
      ],
    },
    {
      key: 'addons',
      name: 'Add-ons',
      selectionType: 'MULTIPLE',
      isRequired: false,
      minSelections: 0,
      maxSelections: 3,
      sortOrder: 2,
      modifiers: [
        ['Extra injera', 2500],
        ['Ayib (cottage cheese)', 3500],
        ['Fried egg', 2000],
        ['Awaze sauce', 1000],
      ],
    },
  ];
  for (const def of groupDefs) {
    const group = await prisma.modifierGroup.create({
      data: {
        tenantId,
        name: def.name,
        selectionType: def.selectionType,
        isRequired: def.isRequired,
        minSelections: def.minSelections,
        maxSelections: def.maxSelections,
        sortOrder: def.sortOrder,
        modifiers: {
          create: def.modifiers.map(([name, priceDeltaMinor, isDefault], idx) => ({
            tenantId,
            name,
            priceDeltaMinor,
            isDefault: Boolean(isDefault),
            sortOrder: idx,
          })),
        },
      },
    });
    modifierGroups[def.key] = group.id;
  }

  type ItemDef = {
    name: string;
    description: string;
    basePriceMinor: number;
    prepMinutes: number;
    station: string;
    dietaryTags?: string[];
    allergens?: string[];
    variants?: Array<{ name: string; priceMinor: number; isDefault?: boolean }>;
    groups?: string[];
  };
  const categoryDefs: Array<{ name: string; description: string; station: string; items: ItemDef[] }> = [
    {
      name: 'Breakfast',
      description: 'Served every morning until 11:30',
      station: 'MAIN',
      items: [
        { name: 'Chechebsa', description: 'Shredded flatbread folded in spiced berbere butter with yoghurt', basePriceMinor: 18000, prepMinutes: 15, station: 'MAIN', dietaryTags: ['vegetarian'], allergens: ['gluten', 'milk'] },
        { name: 'Firfir', description: 'Torn injera sautéed in rich berbere sauce', basePriceMinor: 22000, prepMinutes: 15, station: 'MAIN', dietaryTags: ['vegan'], allergens: ['gluten'], groups: ['spice', 'addons'] },
        { name: 'Enkulal Firfir', description: 'Scrambled eggs with tomato, onion and green pepper, served with injera', basePriceMinor: 16000, prepMinutes: 12, station: 'MAIN', allergens: ['egg', 'gluten'] },
      ],
    },
    {
      name: 'Starters & Salads',
      description: 'Cold starters and fresh salads',
      station: 'COLD',
      items: [
        { name: 'Azifa', description: 'Chilled green lentil salad with mustard, onion and green chilli', basePriceMinor: 14000, prepMinutes: 10, station: 'COLD', dietaryTags: ['vegan'], allergens: ['mustard'] },
        { name: 'Aurevia Garden Salad', description: 'Mixed greens, tomato, cucumber, red onion and house vinaigrette', basePriceMinor: 18000, prepMinutes: 8, station: 'COLD', dietaryTags: ['vegetarian', 'gluten-free'] },
        { name: 'Avocado & Tomato', description: 'Sliced avocado, tomato, onion and chilli-lime dressing', basePriceMinor: 16000, prepMinutes: 8, station: 'COLD', dietaryTags: ['vegan', 'gluten-free'] },
      ],
    },
    {
      name: 'Mains',
      description: 'Ethiopian classics, slow-cooked to order',
      station: 'MAIN',
      items: [
        { name: 'Doro Wat', description: 'Slow-cooked chicken stew in berbere sauce with boiled egg and injera', basePriceMinor: 48000, prepMinutes: 30, station: 'MAIN', allergens: ['egg', 'gluten'], groups: ['portion', 'spice', 'addons'] },
        { name: 'Shiro', description: 'Creamy chickpea and bean stew simmered with berbere and garlic', basePriceMinor: 18000, prepMinutes: 20, station: 'MAIN', dietaryTags: ['vegan'], allergens: ['gluten'], groups: ['portion', 'spice', 'addons'] },
        { name: 'Beyaynetu', description: 'The grand platter: shiro, misir, gomen, atkilt and salads with injera', basePriceMinor: 32000, prepMinutes: 20, station: 'MAIN', dietaryTags: ['vegan'], allergens: ['gluten'], groups: ['addons'] },
      ],
    },
    {
      name: 'Grill',
      description: 'Charcoal-grilled meats and raw beef specialities',
      station: 'GRILL',
      items: [
        { name: 'Beef Tibs', description: 'Sautéed beef cubes with rosemary, onion and green pepper, served sizzling', basePriceMinor: 52000, prepMinutes: 25, station: 'GRILL', allergens: ['gluten'], variants: [{ name: '250 g', priceMinor: 52000, isDefault: true }, { name: '500 g', priceMinor: 98000 }], groups: ['spice'] },
        { name: 'Kitfo', description: 'Minced beef in mitmita and kibbeh butter with ayib and gomen', basePriceMinor: 46000, prepMinutes: 20, station: 'GRILL', allergens: ['milk'], variants: [{ name: 'Regular', priceMinor: 46000, isDefault: true }, { name: 'Special (with ayib & gomen)', priceMinor: 58000 }], groups: ['spice'] },
        { name: 'Gored Gored', description: 'Cubes of raw beef tossed in mitmita, awaze and kibbeh butter', basePriceMinor: 54000, prepMinutes: 20, station: 'GRILL', groups: ['spice'] },
        { name: 'Grilled Tilapia', description: 'Whole Lake Tana tilapia grilled with lemon, garlic and herbs', basePriceMinor: 62000, prepMinutes: 30, station: 'GRILL', dietaryTags: ['gluten-free'], allergens: ['fish'] },
      ],
    },
    {
      name: 'Drinks',
      description: 'Coffee ceremony, fresh juices and refreshments',
      station: 'BAR',
      items: [
        { name: 'Ethiopian Coffee (Jebena)', description: 'Traditional coffee ceremony for two, roasted and brewed to order', basePriceMinor: 8000, prepMinutes: 12, station: 'BAR', dietaryTags: ['vegan', 'gluten-free'] },
        { name: 'Macchiato', description: 'Espresso with steamed milk', basePriceMinor: 7000, prepMinutes: 5, station: 'BAR', dietaryTags: ['vegetarian'], allergens: ['milk'] },
        { name: 'Fresh Avocado Juice', description: 'Avocado blended with lime and a touch of honey', basePriceMinor: 12000, prepMinutes: 6, station: 'BAR', dietaryTags: ['vegetarian', 'gluten-free'] },
        { name: 'Ambo Mineral Water', description: 'Sparkling natural mineral water, 500 ml', basePriceMinor: 5000, prepMinutes: 2, station: 'BAR', dietaryTags: ['vegan', 'gluten-free'] },
        { name: 'Habesha Draft Beer', description: 'Chilled local draught beer, 500 ml', basePriceMinor: 9000, prepMinutes: 3, station: 'BAR', dietaryTags: ['vegan'], allergens: ['gluten'] },
      ],
    },
  ];

  let catOrder = 0;
  for (const cat of categoryDefs) {
    const category = await prisma.menuCategory.create({
      data: { tenantId, menuId: menu.id, name: cat.name, description: cat.description, stationId: stations.get(cat.station)!, sortOrder: catOrder++ },
    });
    let itemOrder = 0;
    for (const item of cat.items) {
      await prisma.menuItem.create({
        data: {
          tenantId,
          categoryId: category.id,
          name: item.name,
          description: item.description,
          basePriceMinor: item.basePriceMinor,
          taxRateBps: null,
          prepMinutes: item.prepMinutes,
          isAvailable: true,
          isActive: true,
          dietaryTags: item.dietaryTags ?? [],
          allergens: item.allergens ?? [],
          sortOrder: itemOrder++,
          variants: item.variants?.length
            ? { create: item.variants.map((v, idx) => ({ tenantId, name: v.name, priceMinor: v.priceMinor, priceDeltaMinor: 0, isDefault: Boolean(v.isDefault), sortOrder: idx })) }
            : undefined,
          modifierGroups: item.groups?.length
            ? { create: item.groups.map((key, idx) => ({ groupId: modifierGroups[key], sortOrder: idx })) }
            : undefined,
        },
      });
    }
  }
  console.log(`Demo restaurant: ${stations.size} stations, ${tables.length} tables with QR codes, menu "${menu.name}" with ${categoryDefs.length} categories`);
}

// Phase seeders are appended below as each phase is implemented (menu, inventory, hotel...).

async function main(): Promise<void> {
  await seedPermissions();
  const planIds = await seedPlans();
  await seedPlatformAdmin();
  if ((process.env.SEED_DEMO_TENANT || 'true') === 'true') {
    await seedDemoTenant(planIds);
  }
  console.log('Seed complete.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

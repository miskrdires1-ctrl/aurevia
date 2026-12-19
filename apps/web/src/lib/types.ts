export interface SubscriptionInfo {
  planCode: string;
  planName: string;
  status: 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'GRACE_PERIOD' | 'SUSPENDED' | 'CANCELLED' | 'EXPIRED';
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  features: Record<string, boolean>;
  maxBranches: number | null;
  maxUsers: number | null;
  maxRooms: number | null;
}

export interface MeResponse {
  user: {
    id: string;
    email: string;
    phone: string | null;
    firstName: string;
    lastName: string;
    status: string;
    isPlatformAdmin: boolean;
    lastLoginAt: string | null;
    createdAt: string;
  };
  tenant: {
    id: string;
    name: string;
    slug: string;
    businessType: string;
    currency: string;
    timezone: string;
    locale: string;
    taxRateBps: number;
    serviceChargeBps: number;
    phone: string | null;
    email: string | null;
    address: string | null;
    logoUrl: string | null;
  } | null;
  subscription: SubscriptionInfo | null;
  branches: Array<{ id: string; name: string; code: string }>;
  roles: string[];
  permissions: string[];
}

export interface Branch {
  id: string;
  tenantId: string;
  name: string;
  code: string;
  address: string | null;
  phone: string | null;
  timezone: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TenantSettings {
  id: string;
  name: string;
  slug: string;
  businessType: string;
  status: string;
  currency: string;
  timezone: string;
  locale: string;
  taxRateBps: number;
  serviceChargeBps: number;
  phone: string | null;
  email: string | null;
  address: string | null;
  logoUrl: string | null;
  createdAt: string;
  counts: { users: number; branches: number };
  subscription: (SubscriptionInfo & { plan?: { priceMonthlyMinor: number; trialDays: number } }) | null;
}

export interface Permission {
  id: string;
  code: string;
  module: string;
  name: string;
  description?: string | null;
}

export interface Role {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
  permissions: Permission[];
  permissionCodes: string[];
}

export interface StaffUser {
  id: string;
  tenantId: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  status: 'ACTIVE' | 'INVITED' | 'SUSPENDED' | 'DISABLED';
  lastLoginAt: string | null;
  createdAt: string;
  roles: Array<{ id: string; code: string; name: string }>;
  roleCodes: string[];
}

export interface Paginated<T> {
  total: number;
  page: number;
  pageSize: number;
  rows: T[];
}

export interface AuditLogRow {
  id: string;
  tenantId: string | null;
  actorUserId: string | null;
  actorType: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  before: unknown;
  after: unknown;
  metadata: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface Plan {
  code: string;
  name: string;
  description: string;
  priceMonthlyMinor: number;
  currency: string;
  trialDays: number;
  features: Record<string, boolean>;
  maxBranches: number | null;
  maxUsers: number | null;
  maxRooms: number | null;
}

export interface PlatformOverview {
  tenants: { total: number; byStatus: Record<string, number> };
  users: number;
  branches: number;
  subscriptions: {
    byStatus: Record<string, number>;
    byPlan: Array<{ planCode: string; planName: string; count: number }>;
  };
  mrrMinor: number;
  currency: string;
  activeSubscriptions: number;
}

export interface PlatformTenantRow {
  id: string;
  name: string;
  slug: string;
  businessType: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  currency: string;
  createdAt: string;
  branches: number;
  users: number;
  subscription: {
    planCode: string;
    planName: string;
    status: string;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
  } | null;
}

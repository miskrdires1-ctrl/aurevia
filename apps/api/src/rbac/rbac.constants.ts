// Canonical RBAC catalog: permissions and default role templates.
// Roles are copied into each tenant on registration so permissions can be tuned per tenant.

export interface PermissionDef {
  code: string;
  module: string;
  name: string;
  description?: string;
}

function p(module: string, action: string, name: string, description?: string): PermissionDef {
  return { code: `${module}:${action}`, module, name, description };
}

export const TENANT_PERMISSIONS: PermissionDef[] = [
  p('branches', 'read', 'View branches'),
  p('branches', 'create', 'Create branches'),
  p('branches', 'update', 'Update branches'),
  p('branches', 'delete', 'Archive branches'),
  p('users', 'read', 'View staff users'),
  p('users', 'create', 'Create staff users'),
  p('users', 'update', 'Update / suspend staff users'),
  p('users', 'assign_role', 'Assign roles to users'),
  p('roles', 'read', 'View roles'),
  p('roles', 'manage', 'Manage roles and permissions'),
  p('settings', 'read', 'View business settings'),
  p('settings', 'update', 'Update business settings'),
  p('audit', 'read', 'View audit logs'),
  p('menu', 'read', 'View menus'),
  p('menu', 'create', 'Create menu content'),
  p('menu', 'update', 'Update menu content'),
  p('menu', 'delete', 'Delete menu content'),
  p('qr', 'read', 'View QR codes'),
  p('qr', 'create', 'Generate QR codes'),
  p('qr', 'revoke', 'Revoke / rotate QR codes'),
  p('tables', 'read', 'View tables'),
  p('tables', 'update', 'Update table status'),
  p('orders', 'read', 'View orders'),
  p('orders', 'create', 'Create orders'),
  p('orders', 'update', 'Update orders'),
  p('orders', 'cancel', 'Cancel orders'),
  p('kitchen', 'read', 'View kitchen tickets'),
  p('kitchen', 'update', 'Advance kitchen tickets'),
  p('pos', 'use', 'Operate POS terminal'),
  p('pos', 'discount', 'Apply discounts in POS'),
  p('pos', 'refund', 'Request refunds in POS'),
  p('payments', 'read', 'View payments'),
  p('payments', 'create', 'Record payments'),
  p('payments', 'verify', 'Verify payments'),
  p('finance', 'read', 'View financial data'),
  p('finance', 'manage', 'Manage finance, shifts and reconciliation'),
  p('finance', 'refund', 'Approve / process refunds'),
  p('reports', 'read', 'View reports'),
  p('reports', 'export', 'Export reports'),
  p('rooms', 'read', 'View rooms'),
  p('rooms', 'update', 'Manage rooms and room status'),
  p('reservations', 'read', 'View reservations'),
  p('reservations', 'create', 'Create reservations'),
  p('reservations', 'update', 'Update reservations'),
  p('reservations', 'cancel', 'Cancel reservations'),
  p('reservations', 'checkin', 'Check guests in'),
  p('reservations', 'checkout', 'Check guests out'),
  p('guests', 'read', 'View guest profiles'),
  p('guests', 'create', 'Create guest profiles'),
  p('guests', 'update', 'Update guest profiles'),
  p('housekeeping', 'read', 'View housekeeping tasks'),
  p('housekeeping', 'update', 'Update housekeeping tasks'),
  p('maintenance', 'read', 'View maintenance requests'),
  p('maintenance', 'create', 'Report maintenance issues'),
  p('maintenance', 'update', 'Resolve maintenance requests'),
  p('inventory', 'read', 'View inventory'),
  p('inventory', 'update', 'Manage ingredients and locations'),
  p('inventory', 'adjust', 'Record stock movements and adjustments'),
  p('suppliers', 'read', 'View suppliers'),
  p('suppliers', 'create', 'Create suppliers'),
  p('suppliers', 'update', 'Update suppliers'),
  p('purchasing', 'read', 'View purchase orders'),
  p('purchasing', 'create', 'Create purchase orders'),
  p('purchasing', 'update', 'Update purchase orders'),
  p('purchasing', 'receive', 'Receive goods'),
  p('employees', 'read', 'View employees'),
  p('employees', 'create', 'Create employees'),
  p('employees', 'update', 'Update employees'),
  p('attendance', 'read', 'View attendance'),
  p('attendance', 'update', 'Record attendance'),
  p('analytics', 'read', 'View analytics and insights'),
  p('notifications', 'read', 'View notifications'),
];

export const PLATFORM_PERMISSIONS: PermissionDef[] = [
  p('platform', 'read', 'View platform administration'),
  p('platform', 'manage', 'Manage platform administration'),
  p('tenants', 'read', 'View tenants'),
  p('tenants', 'manage', 'Manage tenants and subscriptions'),
  p('plans', 'manage', 'Manage subscription plans'),
];

export const ALL_PERMISSIONS: PermissionDef[] = [...TENANT_PERMISSIONS, ...PLATFORM_PERMISSIONS];

export const TENANT_PERMISSION_CODES = TENANT_PERMISSIONS.map((x) => x.code);

export interface RoleTemplate {
  code: string;
  name: string;
  description: string;
  permissions: string[] | 'ALL';
}

const without = (codes: string[], excluded: string[]) => codes.filter((c) => !excluded.includes(c));
const pick = (patterns: string[]) =>
  TENANT_PERMISSION_CODES.filter((code) => patterns.some((pat) => (pat.endsWith(':*') ? code.startsWith(pat.slice(0, -1)) : code === pat)));

export const TENANT_ROLE_TEMPLATES: RoleTemplate[] = [
  {
    code: 'BUSINESS_OWNER',
    name: 'Business Owner',
    description: 'Full control of the business, users, roles and settings.',
    permissions: 'ALL',
  },
  {
    code: 'GENERAL_MANAGER',
    name: 'General Manager',
    description: 'Day-to-day management of all operations.',
    permissions: without(TENANT_PERMISSION_CODES, ['roles:manage', 'users:assign_role', 'settings:update', 'branches:delete']),
  },
  {
    code: 'HOTEL_MANAGER',
    name: 'Hotel Manager',
    description: 'Manages rooms, reservations, guests and housekeeping.',
    permissions: pick([
      'rooms:*', 'reservations:*', 'guests:*', 'housekeeping:*', 'maintenance:*',
      'orders:read', 'orders:create', 'orders:update', 'menu:read', 'tables:read',
      'finance:read', 'reports:read', 'employees:read', 'analytics:read', 'notifications:read', 'settings:read',
    ]),
  },
  {
    code: 'RESTAURANT_MANAGER',
    name: 'Restaurant Manager',
    description: 'Manages menu, tables, orders, kitchen and service staff.',
    permissions: pick([
      'menu:*', 'qr:*', 'tables:*', 'orders:*', 'kitchen:*', 'pos:use', 'pos:discount',
      'payments:read', 'finance:read', 'reports:read', 'inventory:read', 'employees:read',
      'analytics:read', 'notifications:read', 'settings:read',
    ]),
  },
  {
    code: 'RECEPTIONIST',
    name: 'Receptionist',
    description: 'Front desk: reservations, check-in/out, guests and room service orders.',
    permissions: pick([
      'reservations:*', 'guests:read', 'guests:create', 'guests:update', 'rooms:read',
      'orders:read', 'orders:create', 'orders:update', 'menu:read', 'tables:read',
      'housekeeping:read', 'maintenance:create', 'payments:read', 'payments:create',
      'notifications:read', 'qr:read',
    ]),
  },
  {
    code: 'CASHIER',
    name: 'Cashier',
    description: 'Operates POS, shift cash and payments.',
    permissions: pick([
      'pos:use', 'pos:discount', 'payments:read', 'payments:create', 'payments:verify', 'orders:read', 'orders:create', 'orders:update',
      'tables:read', 'menu:read', 'reports:read', 'finance:read', 'notifications:read',
    ]),
  },
  {
    code: 'WAITER',
    name: 'Waiter',
    description: 'Takes and serves orders at tables.',
    permissions: pick([
      'orders:read', 'orders:create', 'orders:update', 'tables:read', 'tables:update', 'menu:read',
      'kitchen:read', 'qr:read', 'notifications:read',
    ]),
  },
  {
    code: 'KITCHEN_STAFF',
    name: 'Kitchen Staff',
    description: 'Prepares orders on the kitchen display.',
    permissions: pick(['kitchen:read', 'kitchen:update', 'orders:read', 'menu:read', 'notifications:read']),
  },
  {
    code: 'INVENTORY_MANAGER',
    name: 'Inventory Manager',
    description: 'Manages stock, recipes, suppliers and purchasing.',
    permissions: pick([
      'inventory:*', 'suppliers:*', 'purchasing:*', 'menu:read', 'menu:update', 'orders:read',
      'reports:read', 'analytics:read', 'notifications:read',
    ]),
  },
  {
    code: 'ACCOUNTANT',
    name: 'Accountant',
    description: 'Finance, reconciliation, expenses and reporting.',
    permissions: pick([
      'finance:*', 'payments:*', 'reports:*', 'orders:read', 'pos:refund', 'analytics:read',
      'audit:read', 'notifications:read', 'settings:read',
    ]),
  },
  {
    code: 'HOUSEKEEPING_STAFF',
    name: 'Housekeeping Staff',
    description: 'Cleans and prepares rooms.',
    permissions: pick(['housekeeping:read', 'housekeeping:update', 'rooms:read', 'maintenance:create', 'maintenance:read', 'notifications:read']),
  },
  {
    code: 'MAINTENANCE_STAFF',
    name: 'Maintenance Staff',
    description: 'Resolves maintenance requests.',
    permissions: pick(['maintenance:read', 'maintenance:update', 'rooms:read', 'housekeeping:read', 'notifications:read']),
  },
  {
    code: 'GUEST',
    name: 'Guest',
    description: 'Guests order through QR codes without an account.',
    permissions: [],
  },
];

export const PLATFORM_ROLE_CODE = 'PLATFORM_SUPER_ADMIN';

export const OWNER_ROLE_CODE = 'BUSINESS_OWNER';

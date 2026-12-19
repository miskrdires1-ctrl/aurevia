export interface StaffRef {
  id: string;
  firstName: string;
  lastName: string;
  email?: string;
}

export interface StationRef {
  id: string;
  name: string;
  code: string;
  isActive?: boolean;
}

export interface Variant {
  id: string;
  menuItemId?: string;
  name: string;
  priceMinor: number | null;
  priceDeltaMinor: number;
  isDefault: boolean;
  isActive: boolean;
  sortOrder: number;
}

export interface Modifier {
  id: string;
  name: string;
  priceDeltaMinor: number;
  isDefault?: boolean;
  isActive?: boolean;
  sortOrder?: number;
}

export interface ModifierGroup {
  id: string;
  name: string;
  selectionType: 'SINGLE' | 'MULTIPLE';
  isRequired: boolean;
  minSelections: number;
  maxSelections: number | null;
  sortOrder: number;
  isActive: boolean;
  modifiers: Modifier[];
  _count?: { items: number };
}

export interface MenuItem {
  id: string;
  tenantId?: string;
  categoryId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  sku: string | null;
  basePriceMinor: number;
  taxRateBps: number | null;
  prepMinutes: number | null;
  isAvailable: boolean;
  isActive: boolean;
  dietaryTags: string[];
  allergens: string[];
  sortOrder: number;
  variants: Variant[];
  modifierGroups: Array<{ id?: string; groupId?: string; sortOrder?: number; group: ModifierGroup }>;
}

export interface MenuCategory {
  id: string;
  menuId?: string;
  name: string;
  description: string | null;
  stationId: string | null;
  station: StationRef | null;
  sortOrder: number;
  isActive: boolean;
  items: MenuItem[];
}

export interface Menu {
  id: string;
  branchId: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  isActive: boolean;
  branch?: { id: string; name: string };
  categories: MenuCategory[];
}

export interface QrCodeRow {
  id: string;
  branchId: string;
  tableId: string | null;
  roomId: string | null;
  targetType: 'TABLE' | 'ROOM';
  token: string;
  label: string | null;
  isActive: boolean;
  revokedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  guestUrl: string;
  isRedeemable: boolean;
  branch?: { id: string; name: string };
  table?: { id: string; name: string; code: string; status: string } | null;
}

export interface DiningTable {
  id: string;
  branchId: string;
  name: string;
  code: string;
  capacity: number;
  zone: string | null;
  status: 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'CLEANING' | 'OUT_OF_SERVICE';
  isActive: boolean;
  branch?: { id: string; name: string };
  qrCodes: QrCodeRow[];
  waiterAssignments: Array<{ id: string; waiter: StaffRef; isActive: boolean }>;
  orders: Array<{ id: string; orderNumber: string; status: string; totalMinor: number; currency: string; guestCount: number | null; createdAt: string }>;
}

export interface OrderItemRow {
  id: string;
  nameSnapshot: string;
  quantity: number;
  unitPriceMinor: number;
  lineSubtotalMinor?: number;
  lineTotalMinor: number;
  taxMinor?: number;
  status: string;
  stationId?: string | null;
  modifiersSnapshot?: Array<{ name: string; priceDeltaMinor?: number }> | null;
  specialInstructions?: string | null;
}

export interface KitchenTicketRow {
  id: string;
  ticketNumber: string;
  status: 'QUEUED' | 'PREPARING' | 'READY' | 'COMPLETED' | 'CANCELLED';
  priority: 'NORMAL' | 'HIGH' | 'URGENT';
  stationId: string;
  station?: StationRef;
  dueAt: string | null;
  startedAt?: string | null;
  readyAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  notes?: string | null;
  order?: {
    id: string;
    orderNumber: string;
    type: string;
    source: string;
    status: string;
    guestName: string | null;
    guestCount: number | null;
    notes: string | null;
    createdAt: string;
    table?: { id: string; name: string; code: string } | null;
    waiter?: StaffRef | null;
  };
  items: Array<{ id: string; nameSnapshot: string; quantity: number; modifiersText: string | null; specialInstructions: string | null; status: string }>;
}

export type OrderStatus = 'PENDING' | 'CONFIRMED' | 'PREPARING' | 'READY' | 'SERVED' | 'COMPLETED' | 'CANCELLED';

export interface OrderRow {
  id: string;
  orderNumber: string;
  branchId: string;
  tableId: string | null;
  status: OrderStatus;
  type: 'DINE_IN' | 'ROOM_SERVICE' | 'TAKEAWAY';
  source: 'GUEST_QR' | 'WAITER' | 'POS' | 'PHONE' | string;
  guestName: string | null;
  guestCount: number | null;
  notes: string | null;
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  serviceChargeMinor: number;
  taxMinor: number;
  totalMinor: number;
  paidMinor?: number;
  createdAt: string;
  confirmedAt: string | null;
  preparingAt?: string | null;
  readyAt?: string | null;
  servedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelReason?: string | null;
  table?: { id: string; name: string; code: string } | null;
  waiter?: StaffRef | null;
  items?: OrderItemRow[];
  statusHistory?: Array<{ id: string; fromStatus: string | null; toStatus: string; changedByType: string; note: string | null; createdAt: string }>;
  kitchenTickets?: KitchenTicketRow[];
  _count?: { items: number };
}

export interface ServiceRequestRow {
  id: string;
  branchId: string;
  tableId: string | null;
  roomId: string | null;
  orderId: string | null;
  type: 'CALL_WAITER' | 'REQUEST_BILL' | 'ASSISTANCE' | 'FEEDBACK' | 'ROOM_SERVICE';
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'CLOSED';
  message: string | null;
  rating: number | null;
  guestLabel: string | null;
  createdAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  table?: { id: string; name: string } | null;
  order?: { id: string; orderNumber: string; status: string } | null;
  handledBy?: StaffRef | null;
}

/** "12.50" → 1250 (integer minor units). Returns null for invalid input. */
export function majorToMinor(input: string, allowNegative = false): number | null {
  const cleaned = input.trim().replace(/,/g, '');
  const re = allowNegative ? /^-?\d{1,9}(\.\d{1,2})?$/ : /^\d{1,9}(\.\d{1,2})?$/;
  if (!re.test(cleaned)) return null;
  const neg = cleaned.startsWith('-');
  const [whole, frac = ''] = (neg ? cleaned.slice(1) : cleaned).split('.');
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return neg ? -minor : minor;
}

/** 1250 → "12.50" */
export function minorToMajor(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return '';
  const neg = minor < 0;
  const abs = Math.abs(minor);
  return `${neg ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export const ORDER_STATUS_TONE: Record<string, string> = {
  PENDING: 'badge-warning',
  CONFIRMED: 'badge-gold',
  PREPARING: 'badge-gold',
  READY: 'badge-success',
  SERVED: 'badge-neutral',
  COMPLETED: 'badge-neutral',
  CANCELLED: 'badge-danger',
  OPEN: 'badge-warning',
  ACKNOWLEDGED: 'badge-gold',
  RESOLVED: 'badge-success',
  CLOSED: 'badge-neutral',
  AVAILABLE: 'badge-success',
  OCCUPIED: 'badge-gold',
  RESERVED: 'badge-neutral',
  CLEANING: 'badge-warning',
  OUT_OF_SERVICE: 'badge-danger',
  QUEUED: 'badge-warning',
  URGENT: 'badge-danger',
  HIGH: 'badge-gold',
  NORMAL: 'badge-neutral',
};

export function label(value: string): string {
  return value.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

export function orderTypeLabel(type: string): string {
  return type === 'DINE_IN' ? 'Dine-in' : type === 'ROOM_SERVICE' ? 'Room service' : type === 'TAKEAWAY' ? 'Takeaway' : label(type);
}

/** Manual status transitions available to staff from a given order status. */
export const ORDER_ACTIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED', 'CANCELLED'],
  SERVED: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

export function actionLabel(status: OrderStatus): string {
  switch (status) {
    case 'CONFIRMED':
      return 'Confirm order';
    case 'PREPARING':
      return 'Start preparing';
    case 'READY':
      return 'Mark ready';
    case 'SERVED':
      return 'Mark served';
    case 'COMPLETED':
      return 'Complete';
    case 'CANCELLED':
      return 'Cancel order';
    default:
      return label(status);
  }
}

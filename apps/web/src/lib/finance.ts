import type { StaffRef } from './restaurant';

export type PaymentMethod = 'CASH' | 'TELEBIRR' | 'CBE_BIRR' | 'BOA' | 'BANK_TRANSFER' | 'CARD';

export const PAYMENT_METHODS: PaymentMethod[] = ['CASH', 'TELEBIRR', 'CBE_BIRR', 'BOA', 'BANK_TRANSFER', 'CARD'];

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  TELEBIRR: 'Telebirr',
  CBE_BIRR: 'CBE Birr',
  BOA: 'Bank of Abyssinia (BOA)',
  BANK_TRANSFER: 'Bank transfer',
  CARD: 'Card',
};

export function methodLabel(code: string): string {
  return PAYMENT_METHOD_LABEL[code as PaymentMethod] ?? code.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

export type PaymentStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'PARTIALLY_REFUNDED' | 'REFUNDED' | 'FAILED' | 'CANCELLED';
export type RefundStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PROCESSED' | 'FAILED';
export type ExpenseStatus = 'RECORDED' | 'APPROVED' | 'VOID';
export type LedgerType = 'SALE' | 'PAYMENT' | 'REFUND' | 'EXPENSE' | 'ADJUSTMENT' | 'SUBSCRIPTION_INVOICE';

export const FINANCE_STATUS_TONE: Record<string, string> = {
  PENDING: 'badge-warning',
  PROCESSING: 'badge-warning',
  APPROVED: 'badge-gold',
  COMPLETED: 'badge-success',
  PARTIALLY_REFUNDED: 'badge-gold',
  REFUNDED: 'badge-neutral',
  REJECTED: 'badge-danger',
  FAILED: 'badge-danger',
  CANCELLED: 'badge-neutral',
  OPEN: 'badge-warning',
  CLOSED: 'badge-neutral',
  RECORDED: 'badge-gold',
  VOID: 'badge-neutral',
  CREDIT: 'badge-success',
  DEBIT: 'badge-danger',
  SENT: 'badge-warning',
  PROOF_SUBMITTED: 'badge-gold',
  RECEIVED: 'badge-success',
};

// ── Guest payment requests ───────────────────────────────────────────────────

export type PaymentRequestStatus = 'SENT' | 'PROOF_SUBMITTED' | 'RECEIVED' | 'COMPLETED' | 'CANCELLED';

export const PAYMENT_REQUEST_STATUS_LABEL: Record<PaymentRequestStatus, string> = {
  SENT: 'Awaiting guest payment',
  PROOF_SUBMITTED: 'Proof attached — confirm receipt',
  RECEIVED: 'Money received — awaiting waiter photo',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

export interface PaymentRequestChannel {
  code: PaymentMethod;
  label: string;
  accountNumber: string;
  accountName: string | null;
  bankName: string | null;
  instructions: string | null;
}

export interface PaymentRequestRow {
  id: string;
  branchId: string;
  orderId: string;
  amountMinor: number;
  currency: string;
  status: PaymentRequestStatus;
  channels: PaymentRequestChannel[];
  note: string | null;
  sentAt: string;
  receivedAt: string | null;
  receiveNote: string | null;
  proofUploadedAt: string | null;
  proofNote: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  paymentId: string | null;
  proofDocumentId: string | null;
  hasProof: boolean;
  proofUrl: string | null;
  createdAt: string;
  updatedAt: string;
  requestedBy: StaffRef | null;
  receivedBy: StaffRef | null;
  proofUploadedBy: StaffRef | null;
  payment: {
    id: string;
    reference: string;
    methodKind: PaymentMethod;
    status: PaymentStatus;
    amountMinor: number;
    currency: string;
    providerReference: string | null;
    verifiedAt: string | null;
    verifiedSource: string | null;
  } | null;
  proofDocument: { id: string; fileName: string; mimeType: string; sizeBytes: number; checksum: string | null; createdAt: string } | null;
  order?: {
    id: string;
    orderNumber: string;
    status: string;
    branchId: string;
    tableId: string | null;
    totalMinor: number;
    paidMinor: number;
    currency: string;
    table: { id: string; name: string } | null;
  };
}

// ── Registers & shifts ───────────────────────────────────────────────────────

export interface RegisterRow {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  code: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  openShift: { id: string; cashierId: string; cashierName: string; openedAt: string; openingFloatMinor: number } | null;
}

export interface ShiftMethodSummary {
  methodKind: PaymentMethod;
  label: string;
  openingFloatMinor: number;
  paymentsMinor: number;
  refundsMinor: number;
  expectedMinor: number;
  countedMinor: number | null;
  varianceMinor: number | null;
  paymentsCount: number;
  refundsCount: number;
}

export interface ReconciliationRecordRow {
  id: string;
  methodKind: PaymentMethod;
  expectedMinor: number;
  countedMinor: number;
  varianceMinor: number;
  notes: string | null;
  reconciledAt: string;
}

export interface ShiftDetail {
  id: string;
  status: 'OPEN' | 'CLOSED';
  branchId: string;
  branchName: string;
  registerId: string;
  registerName: string;
  registerCode: string;
  cashierId: string;
  cashierName: string;
  openingFloatMinor: number;
  expectedCashMinor: number;
  countedCashMinor: number | null;
  varianceMinor: number | null;
  cashPaymentsMinor: number;
  cashRefundsMinor: number;
  nonCashExpectedMinor: number;
  paymentsCount: number;
  refundsCount: number;
  methods: ShiftMethodSummary[];
  reconciliationRecords: ReconciliationRecordRow[];
  notes: string | null;
  openedAt: string;
  closedAt: string | null;
}

export interface ShiftRow {
  id: string;
  status: 'OPEN' | 'CLOSED';
  branchId: string;
  branchName: string;
  registerId: string;
  registerName: string;
  registerCode: string;
  cashierId: string;
  cashierName: string;
  openingFloatMinor: number;
  expectedCashMinor: number;
  countedCashMinor: number | null;
  varianceMinor: number | null;
  notes: string | null;
  openedAt: string;
  closedAt: string | null;
}

// ── Bills ────────────────────────────────────────────────────────────────────

export interface BillRow {
  id: string;
  orderNumber: string;
  status: string;
  type: string;
  source: string;
  branchId: string;
  branchName: string;
  tableId: string | null;
  tableName: string | null;
  guestName: string | null;
  waiterName: string | null;
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  serviceChargeMinor: number;
  taxMinor: number;
  totalMinor: number;
  paidMinor: number;
  refundedMinor: number;
  dueMinor: number;
  isSettled: boolean;
  itemCount: number;
  paymentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface BillItemRow {
  id: string;
  menuItemId: string | null;
  nameSnapshot: string;
  variantNameSnapshot: string | null;
  unitPriceMinor: number;
  quantity: number;
  modifiersSnapshot: Array<{ name: string; priceDeltaMinor?: number }> | null;
  modifiersTotalMinor: number;
  lineSubtotalMinor: number;
  taxRateBps: number;
  taxMinor: number;
  lineTotalMinor: number;
  specialInstructions: string | null;
  status: string;
}

export interface ReceiptSummary {
  id: string;
  receiptNumber: string;
  type: 'PAYMENT' | 'REFUND' | 'FOLIO';
  totalMinor: number;
  issuedAt: string;
}

export interface RefundRow {
  id: string;
  paymentId: string;
  orderId: string | null;
  shiftId: string | null;
  amountMinor: number;
  currency: string;
  reason: string;
  status: RefundStatus;
  providerRefundId: string | null;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
  requestedById: string | null;
  approvedById: string | null;
  requestedBy?: StaffRef | null;
  approvedBy?: StaffRef | null;
  payment?: {
    id: string;
    reference: string;
    methodKind: PaymentMethod;
    status: PaymentStatus;
    amountMinor: number;
    refundedMinor: number;
    orderId: string | null;
    verifiedAt: string | null;
    providerReference: string | null;
  };
  order?: { id: string; orderNumber: string; status: string; totalMinor: number; paidMinor: number; refundedMinor: number } | null;
  shift?: { id: string; status: string; openedAt: string; closedAt: string | null } | null;
}

export interface PaymentRow {
  id: string;
  branchId: string;
  orderId: string | null;
  shiftId: string | null;
  providerId: string | null;
  methodKind: PaymentMethod;
  status: PaymentStatus;
  amountMinor: number;
  currency: string;
  amountTenderedMinor: number | null;
  changeMinor: number | null;
  reference: string;
  providerTransactionId: string | null;
  providerReference: string | null;
  verifiedAt: string | null;
  verifiedById: string | null;
  verifiedSource: string | null;
  failureReason: string | null;
  refundedMinor: number;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  order?: {
    id: string;
    orderNumber: string;
    status: string;
    totalMinor: number;
    paidMinor: number;
    refundedMinor: number;
    branchId: string;
    tableId: string | null;
    table: { id: string; name: string } | null;
  } | null;
  provider?: { id: string; code: string; name: string; kind: string } | null;
  createdBy?: StaffRef | null;
  refunds?: RefundRow[];
  receipts?: ReceiptSummary[];
}

export interface BillDetail {
  id: string;
  orderNumber: string;
  status: string;
  type: string;
  source: string;
  branchId: string;
  branch: { id: string; name: string; address: string | null; phone: string | null };
  tableId: string | null;
  table: { id: string; name: string } | null;
  waiter: StaffRef | null;
  guestName: string | null;
  guestCount: number | null;
  notes: string | null;
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  discountReason: string | null;
  serviceChargeMinor: number;
  taxMinor: number;
  totalMinor: number;
  paidMinor: number;
  refundedMinor: number;
  dueMinor: number;
  isSettled: boolean;
  isFullyPaid: boolean;
  canDiscount: boolean;
  canSplit: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  items: BillItemRow[];
  payments: PaymentRow[];
  receipts: ReceiptSummary[];
}

// ── Providers ────────────────────────────────────────────────────────────────

export interface ProviderInfo {
  code: PaymentMethod;
  label: string;
  kind: string;
  mode: 'CASH' | 'MANUAL' | 'EXTERNAL';
  description: string;
  pendingHint: string | null;
  isBuiltIn: boolean;
  isEnabled: boolean;
  isConfigured: boolean;
  isConnected: boolean;
  hasCredentials: boolean;
  hasWebhookSecret: boolean;
  webhookSecretSet: boolean;
  webhookPath: string | null;
  available: boolean;
  availabilityReason: string | null;
  config: Record<string, unknown> | null;
  lastVerifiedAt: string | null;
  updatedAt: string | null;
}

// ── Receipts ─────────────────────────────────────────────────────────────────

export interface ReceiptRow {
  id: string;
  receiptNumber: string;
  type: 'PAYMENT' | 'REFUND' | 'FOLIO';
  branchId: string;
  orderId: string | null;
  paymentId: string | null;
  shiftId: string | null;
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  serviceMinor: number;
  taxMinor: number;
  totalMinor: number;
  issuedAt: string;
  order?: { id: string; orderNumber: string } | null;
  payment?: { id: string; reference: string; methodKind: PaymentMethod; status: PaymentStatus } | null;
  shift?: { id: string; openedAt: string; closedAt: string | null } | null;
}

export interface PaymentReceiptSnapshot {
  type: 'PAYMENT';
  issuedAt: string;
  business: { name: string; branch: string; address: string | null; phone: string | null };
  order: { id: string; orderNumber: string; type: string; table: string | null; guestName: string | null; status: string; currency: string };
  items: Array<{ name: string; variant: string | null; modifiersText: string | null; quantity: number; unitPriceMinor: number; lineTotalMinor: number }>;
  totals: {
    subtotalMinor: number;
    discountMinor: number;
    serviceChargeMinor: number;
    taxMinor: number;
    totalMinor: number;
    paidMinor: number;
    dueMinor: number;
  };
  payment: {
    id: string;
    reference: string;
    methodKind: PaymentMethod;
    methodLabel: string;
    amountMinor: number;
    amountTenderedMinor: number | null;
    changeMinor: number | null;
    providerReference: string | null;
    providerTransactionId: string | null;
    verifiedSource: string | null;
    verifiedAt: string;
  };
}

export interface RefundReceiptSnapshot {
  type: 'REFUND';
  issuedAt: string;
  business: { name: string; branch: string; address: string | null; phone: string | null };
  order: { id: string; orderNumber: string } | null;
  payment: {
    id: string;
    reference: string;
    methodKind: PaymentMethod;
    methodLabel: string;
    amountMinor: number;
    refundedMinor: number;
    status: PaymentStatus;
    providerRefundId: string | null;
  };
  refund: { id: string; amountMinor: number; currency: string; reason: string; processedAt: string; processedBy: string };
}

export interface ReceiptDetail extends ReceiptRow {
  branch: { id: string; name: string };
  issuedBy: StaffRef | null;
  snapshot: PaymentReceiptSnapshot | RefundReceiptSnapshot | Record<string, unknown>;
}

// ── Expenses & ledger ────────────────────────────────────────────────────────

export interface ExpenseRow {
  id: string;
  branchId: string | null;
  category: string;
  description: string;
  amountMinor: number;
  currency: string;
  expenseDate: string;
  paidFrom: string | null;
  status: ExpenseStatus;
  approvedAt: string | null;
  approvedById: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  createdAt: string;
  updatedAt: string;
  branch: { id: string; name: string } | null;
  createdBy: StaffRef | null;
}

export interface LedgerRow {
  id: string;
  branchId: string | null;
  shiftId: string | null;
  type: LedgerType;
  direction: 'CREDIT' | 'DEBIT';
  amountMinor: number;
  currency: string;
  referenceType: string | null;
  referenceId: string | null;
  description: string;
  occurredAt: string;
  createdById: string | null;
  createdAt: string;
  branch?: { id: string; name: string } | null;
}

// ── Reports ──────────────────────────────────────────────────────────────────

export interface ReportByMethod {
  methodKind: PaymentMethod;
  label: string;
  paymentsMinor: number;
  paymentsCount: number;
  refundsMinor: number;
  refundsCount: number;
  netMinor: number;
}

export interface ReportBranchRow {
  branchId: string;
  branchName: string;
  ordersCompleted: number;
  grossSalesMinor: number;
  discountsMinor: number;
  serviceChargesMinor: number;
  taxesMinor: number;
  totalBilledMinor: number;
  refundsMinor: number;
  paymentsMinor: number;
  expensesMinor: number;
  netSalesMinor: number;
  netCollectedMinor: number;
  netProfitMinor: number;
}

export interface ReportDailyRow {
  date: string;
  ordersCompleted: number;
  grossSalesMinor: number;
  discountsMinor: number;
  serviceChargesMinor: number;
  taxesMinor: number;
  totalBilledMinor: number;
  refundsMinor: number;
  paymentsMinor: number;
  expensesMinor: number;
  netSalesMinor: number;
  netCollectedMinor: number;
  netProfitMinor: number;
}

export interface ReportResponse {
  range: { from: string; to: string; days: number; branchId: string | null; branchName: string | null };
  tenantName: string;
  currency: string;
  sales: {
    ordersCompleted: number;
    grossSalesMinor: number;
    discountsMinor: number;
    serviceChargesMinor: number;
    taxesMinor: number;
    totalBilledMinor: number;
    refundsMinor: number;
    netSalesMinor: number;
  };
  collections: {
    paymentsMinor: number;
    refundsPaidMinor: number;
    netCollectedMinor: number;
    byMethod: ReportByMethod[];
  };
  outstanding: { outstandingMinor: number; billsCount: number };
  expenses: { expensesMinor: number; unallocatedMinor: number; byCategory: Array<{ category: string; amountMinor: number }> };
  profit: { netSalesMinor: number; expensesMinor: number; netProfitMinor: number; marginBps: number | null };
  reconciliation: { closedShifts: number; overShortMinor: number; shortShifts: number; overShifts: number };
  byBranch: ReportBranchRow[];
  daily: ReportDailyRow[];
  definitions: Record<string, string>;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** yyyy-mm-dd for today in UTC — the reports and ledger date filters are UTC calendar days. */
export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return `pos-${crypto.randomUUID()}`;
  return `pos-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function varianceTone(minor: number | null | undefined): string {
  if (minor === null || minor === undefined || minor === 0) return 'text-ink-2';
  return minor > 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]';
}

import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export const PAYMENT_METHODS = ['CASH', 'TELEBIRR', 'CBE_BIRR', 'BOA', 'BANK_TRANSFER', 'CARD'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Methods that can only be confirmed by a signed provider webhook (never manually). */
export const EXTERNAL_PAYMENT_METHODS: readonly PaymentMethod[] = ['CARD'];

/** Methods the guest can pay to a business account number and the cashier confirms against the transaction reference. */
export const PAYMENT_REQUEST_CHANNEL_METHODS: readonly PaymentMethod[] = ['TELEBIRR', 'CBE_BIRR', 'BOA', 'BANK_TRANSFER'];

export const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// ── Registers & shifts ───────────────────────────────────────────────────────

export class CreateRegisterDto {
  @IsUUID()
  branchId: string;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name: string;

  @Matches(/^[A-Z0-9_-]{1,20}$/, { message: 'code must be 1-20 characters of A-Z, 0-9, underscore or dash' })
  code: string;
}

export class UpdateRegisterDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ListShiftsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsIn(['OPEN', 'CLOSED'])
  status?: 'OPEN' | 'CLOSED';

  @IsOptional()
  @IsUUID()
  registerId?: string;
}

export class OpenShiftDto {
  @IsUUID()
  branchId: string;

  @IsUUID()
  registerId: string;

  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  openingFloatMinor: number;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  notes?: string;
}

export class ShiftMethodCountDto {
  @IsIn(PAYMENT_METHODS)
  methodKind: PaymentMethod;

  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  countedMinor: number;
}

export class CloseShiftDto {
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  countedCashMinor: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => ShiftMethodCountDto)
  methodCounts?: ShiftMethodCountDto[];

  @IsOptional()
  @IsString()
  @MaxLength(400)
  notes?: string;
}

// ── Bills (POS view of restaurant orders) ────────────────────────────────────

export class ListBillsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsIn(['open', 'settled', 'all'])
  status?: 'open' | 'settled' | 'all';

  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;
}

export class ApplyDiscountDto {
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  amountMinor: number;

  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(240)
  reason?: string;
}

export class SplitItemDto {
  @IsUUID()
  orderItemId: string;

  @IsInt()
  @Min(1)
  @Max(99)
  quantity: number;
}

export class SplitBillDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => SplitItemDto)
  items: SplitItemDto[];
}

// ── Payments & providers ─────────────────────────────────────────────────────

export class CreatePaymentDto {
  @IsUUID()
  orderId: string;

  @IsIn(PAYMENT_METHODS)
  methodKind: PaymentMethod;

  @IsInt()
  @Min(1)
  @Max(1_000_000_000)
  amountMinor: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  amountTenderedMinor?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  notes?: string;

  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(100)
  idempotencyKey?: string;
}

export class ListPaymentsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z_]+(,[A-Z_]+)*$/, { message: 'status must be a comma-separated list of statuses' })
  status?: string;

  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  methodKind?: PaymentMethod;

  @IsOptional()
  @IsUUID()
  orderId?: string;

  @IsOptional()
  @IsUUID()
  shiftId?: string;

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}

export class VerifyPaymentDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  providerReference: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  note?: string;
}

export class CancelPaymentDto {
  @IsOptional()
  @IsString()
  @MaxLength(240)
  reason?: string;
}

export class UpdateProviderDto {
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  /** Provider API credentials (stored AES-256-GCM encrypted, never returned). */
  @IsOptional()
  @IsObject()
  credentials?: Record<string, unknown>;

  /** Shared secret used to sign provider webhooks (HMAC-SHA256 over the raw body). */
  @IsOptional()
  @IsString()
  @MinLength(16)
  @MaxLength(200)
  webhookSecret?: string;

  /** Public configuration such as the account number shown to guests on payment requests. */
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}

// ── Guest payment requests ───────────────────────────────────────────────────

export class CreatePaymentRequestDto {
  @IsUUID()
  orderId: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  note?: string;
}

export class ListPaymentRequestsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  orderId?: string;

  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z_]+(,[A-Z_]+)*$/, { message: 'status must be a comma-separated list of statuses' })
  status?: string;
}

export class UploadPaymentProofDto {
  /** Base64-encoded JPEG/PNG/WebP photo of the guest's transaction. */
  @IsString()
  @MinLength(64)
  @MaxLength(12_000_000)
  imageBase64: string;

  @IsIn(['image/jpeg', 'image/png', 'image/webp'])
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';

  @IsOptional()
  @IsString()
  @MaxLength(240)
  note?: string;
}

export class ReceivePaymentRequestDto {
  @IsIn(PAYMENT_REQUEST_CHANNEL_METHODS)
  methodKind: PaymentMethod;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  transactionRef: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  note?: string;
}

export class CancelPaymentRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(240)
  reason?: string;
}

// ── Receipts ─────────────────────────────────────────────────────────────────

export class ListReceiptsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  orderId?: string;

  @IsOptional()
  @IsUUID()
  paymentId?: string;

  @IsOptional()
  @IsIn(['PAYMENT', 'REFUND', 'FOLIO'])
  type?: 'PAYMENT' | 'REFUND' | 'FOLIO';
}

// ── Refunds ──────────────────────────────────────────────────────────────────

export class CreateRefundDto {
  @IsUUID()
  paymentId: string;

  @IsInt()
  @Min(1)
  @Max(1_000_000_000)
  amountMinor: number;

  @IsString()
  @MinLength(3)
  @MaxLength(240)
  reason: string;
}

export class RejectRefundDto {
  @IsOptional()
  @IsString()
  @MaxLength(240)
  reason?: string;
}

export class ProcessRefundDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  providerRefundId?: string;
}

export class ListRefundsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'PROCESSED', 'FAILED'])
  status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'PROCESSED' | 'FAILED';

  @IsOptional()
  @IsUUID()
  paymentId?: string;

  @IsOptional()
  @IsUUID()
  branchId?: string;
}

// ── Expenses ─────────────────────────────────────────────────────────────────

export class CreateExpenseDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsString()
  @MinLength(2)
  @MaxLength(60)
  category: string;

  @IsString()
  @MinLength(2)
  @MaxLength(240)
  description: string;

  @IsInt()
  @Min(1)
  @Max(1_000_000_000)
  amountMinor: number;

  @Matches(DATE_ONLY, { message: 'expenseDate must be YYYY-MM-DD' })
  expenseDate: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  paidFrom?: string;
}

export class ListExpensesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsIn(['RECORDED', 'APPROVED', 'VOID'])
  status?: 'RECORDED' | 'APPROVED' | 'VOID';

  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}

export class VoidExpenseDto {
  @IsOptional()
  @IsString()
  @MaxLength(240)
  reason?: string;
}

// ── Reports & ledger ─────────────────────────────────────────────────────────

export class ReportQueryDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}

export class ListLedgerQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsIn(['SALE', 'PAYMENT', 'REFUND', 'EXPENSE', 'ADJUSTMENT', 'SUBSCRIPTION_INVOICE'])
  type?: 'SALE' | 'PAYMENT' | 'REFUND' | 'EXPENSE' | 'ADJUSTMENT' | 'SUBSCRIPTION_INVOICE';

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}

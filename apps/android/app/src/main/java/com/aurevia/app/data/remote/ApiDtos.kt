package com.aurevia.app.data.remote

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// ── Auth ─────────────────────────────────────────────────────────────────────

@Serializable data class LoginRequest(val email: String, val password: String)
@Serializable data class RefreshRequest(val refreshToken: String)
@Serializable data class LogoutRequest(val refreshToken: String)
@Serializable data class SimpleOk(val success: Boolean = true)

@Serializable
data class LoginUserDto(
    val id: String,
    val email: String = "",
    val firstName: String = "",
    val lastName: String = "",
    val tenantId: String? = null,
    val isPlatformAdmin: Boolean = false,
)

@Serializable
data class LoginResponse(
    val accessToken: String,
    val refreshToken: String,
    val sessionId: String = "",
    val accessTokenExpiresIn: String = "",
    val refreshTokenExpiresAt: String? = null,
    val user: LoginUserDto,
)

@Serializable
data class MeResponse(
    val user: MeUserDto,
    val tenant: TenantDto,
    val subscription: SubscriptionDto? = null,
    val branches: List<BranchDto> = emptyList(),
    val roles: List<String> = emptyList(),
    val permissions: List<String> = emptyList(),
)

@Serializable
data class MeUserDto(
    val id: String,
    val email: String = "",
    val phone: String? = null,
    val firstName: String = "",
    val lastName: String = "",
    val status: String = "ACTIVE",
    val isPlatformAdmin: Boolean = false,
    val lastLoginAt: String? = null,
    val createdAt: String? = null,
)

@Serializable
data class TenantDto(
    val id: String = "",
    val name: String = "",
    val slug: String = "",
    val businessType: String = "",
    val currency: String = "ETB",
    val timezone: String = "",
    val locale: String = "en",
    val taxRateBps: Int = 0,
    val serviceChargeBps: Int = 0,
    val phone: String? = null,
    val email: String? = null,
    val address: String? = null,
    val logoUrl: String? = null,
)

@Serializable
data class SubscriptionDto(
    val planCode: String = "",
    val planName: String = "",
    val status: String = "",
    val maxBranches: Int = 0,
    val maxUsers: Int = 0,
    val maxRooms: Int = 0,
)

@Serializable data class BranchDto(val id: String, val name: String = "", val code: String = "")
@Serializable data class BranchRefDto(val id: String = "", val name: String = "")
@Serializable data class HealthDto(val status: String = "unknown", val db: String = "unknown")

// ── Menu ─────────────────────────────────────────────────────────────────────

@Serializable
data class MenuTreeDto(
    val id: String,
    val name: String = "",
    val description: String? = null,
    val isDefault: Boolean = false,
    val isActive: Boolean = true,
    val categories: List<MenuCategoryDto> = emptyList(),
)

@Serializable
data class MenuCategoryDto(
    val id: String,
    val name: String = "",
    val description: String? = null,
    val sortOrder: Int = 0,
    val isActive: Boolean = true,
    val items: List<MenuItemDto> = emptyList(),
)

@Serializable
data class MenuItemDto(
    val id: String,
    val categoryId: String = "",
    val name: String = "",
    val description: String? = null,
    val imageUrl: String? = null,
    val basePriceMinor: Long = 0,
    val taxRateBps: Int? = null,
    val prepMinutes: Int? = null,
    val isAvailable: Boolean = true,
    val isActive: Boolean = true,
    val dietaryTags: List<String> = emptyList(),
    val allergens: List<String> = emptyList(),
    val variants: List<MenuVariantDto> = emptyList(),
    val modifierGroups: List<ItemModifierGroupDto> = emptyList(),
)

@Serializable
data class MenuVariantDto(
    val id: String,
    val name: String = "",
    val priceMinor: Long? = null,
    val priceDeltaMinor: Long = 0,
    val isDefault: Boolean = false,
    val isActive: Boolean = true,
    val sortOrder: Int = 0,
)

@Serializable
data class ItemModifierGroupDto(
    val groupId: String = "",
    val sortOrder: Int = 0,
    val group: ModifierGroupDto,
)

@Serializable
data class ModifierGroupDto(
    val id: String,
    val name: String = "",
    val selectionType: String = "MULTIPLE",
    val isRequired: Boolean = false,
    val minSelections: Int = 0,
    val maxSelections: Int? = null,
    val isActive: Boolean = true,
    val sortOrder: Int = 0,
    val modifiers: List<ModifierDto> = emptyList(),
)

@Serializable
data class ModifierDto(
    val id: String,
    val name: String = "",
    val priceDeltaMinor: Long = 0,
    val isDefault: Boolean = false,
    val isActive: Boolean = true,
    val sortOrder: Int = 0,
)

// ── Tables ───────────────────────────────────────────────────────────────────

@Serializable
data class TableDto(
    val id: String,
    val name: String = "",
    val code: String = "",
    val capacity: Int = 0,
    val zone: String? = null,
    val status: String = "AVAILABLE",
    val isActive: Boolean = true,
    val branch: BranchRefDto? = null,
    val waiterAssignments: List<WaiterAssignmentDto> = emptyList(),
    val orders: List<TableOrderDto> = emptyList(),
)

@Serializable
data class TableOrderDto(
    val id: String = "",
    val orderNumber: String = "",
    val status: String = "",
    val totalMinor: Long = 0,
    val currency: String = "ETB",
    val guestCount: Int? = null,
    val createdAt: String? = null,
)

@Serializable
data class WaiterAssignmentDto(
    val id: String = "",
    val isActive: Boolean = false,
    val waiter: PersonDto? = null,
)

@Serializable
data class PersonDto(
    val id: String = "",
    val firstName: String = "",
    val lastName: String = "",
) {
    val fullName: String get() = listOf(firstName, lastName).filter { it.isNotBlank() }.joinToString(" ")
}

@Serializable
data class TableRefDto(val id: String = "", val name: String = "", val code: String? = null)

@Serializable
data class BillBranchDto(
    val id: String = "",
    val name: String = "",
    val address: String? = null,
    val phone: String? = null,
)

// ── Orders ───────────────────────────────────────────────────────────────────

@Serializable
data class OrdersPageDto(
    val total: Int = 0,
    val page: Int = 1,
    val pageSize: Int = 20,
    val rows: List<OrderDto> = emptyList(),
)

@Serializable
data class OrderDto(
    val id: String,
    val branchId: String = "",
    val sequenceNo: Int = 0,
    val orderNumber: String = "",
    val type: String = "DINE_IN",
    val source: String = "",
    val status: String = "PENDING",
    val tableId: String? = null,
    val guestName: String? = null,
    val guestPhone: String? = null,
    val guestCount: Int? = null,
    val waiterId: String? = null,
    val notes: String? = null,
    val currency: String = "ETB",
    val subtotalMinor: Long = 0,
    val discountMinor: Long = 0,
    val serviceChargeMinor: Long = 0,
    val taxMinor: Long = 0,
    val totalMinor: Long = 0,
    val paidMinor: Long = 0,
    val refundedMinor: Long = 0,
    val discountReason: String? = null,
    val placedAt: String? = null,
    val confirmedAt: String? = null,
    val preparingAt: String? = null,
    val readyAt: String? = null,
    val servedAt: String? = null,
    val completedAt: String? = null,
    val cancelledAt: String? = null,
    val cancelReason: String? = null,
    val createdAt: String? = null,
    val updatedAt: String? = null,
    val table: TableRefDto? = null,
    val branch: BillBranchDto? = null,
    val waiter: PersonDto? = null,
    @SerialName("_count") val count: CountDto? = null,
    val items: List<OrderItemDto> = emptyList(),
    val statusHistory: List<StatusHistoryDto> = emptyList(),
    val kitchenTickets: List<KitchenTicketDto> = emptyList(),
    // Bill detail extensions (GET /pos/bills/:orderId)
    val payments: List<PaymentDto> = emptyList(),
    val receipts: List<ReceiptSummaryDto> = emptyList(),
    val dueMinor: Long? = null,
    val isSettled: Boolean? = null,
    val isFullyPaid: Boolean? = null,
    val canDiscount: Boolean? = null,
    val canSplit: Boolean? = null,
) {
    val itemCount: Int get() = count?.items ?: items.sumOf { it.quantity }
    val balanceDueMinor: Long get() = dueMinor ?: (totalMinor - paidMinor).coerceAtLeast(0)
    val settled: Boolean get() = isSettled ?: (balanceDueMinor <= 0 && status != "CANCELLED")
}

@Serializable data class CountDto(val items: Int = 0)

@Serializable
data class OrderItemDto(
    val id: String = "",
    val menuItemId: String = "",
    val nameSnapshot: String = "",
    val variantNameSnapshot: String? = null,
    val unitPriceMinor: Long = 0,
    val quantity: Int = 1,
    val modifiersSnapshot: List<ModifierSnapshotDto> = emptyList(),
    val modifiersTotalMinor: Long = 0,
    val lineSubtotalMinor: Long = 0,
    val taxRateBps: Int = 0,
    val taxMinor: Long = 0,
    val lineTotalMinor: Long = 0,
    val specialInstructions: String? = null,
    val status: String = "PENDING",
    val prepMinutes: Int? = null,
    val createdAt: String? = null,
) {
    val modifiersText: String? get() = modifiersSnapshot.takeIf { it.isNotEmpty() }?.joinToString(", ") { it.name }
    val effectiveUnitMinor: Long get() = unitPriceMinor + modifiersTotalMinor
}

@Serializable
data class ModifierSnapshotDto(
    val name: String = "",
    val groupName: String = "",
    val priceDeltaMinor: Long = 0,
)

@Serializable
data class StatusHistoryDto(
    val fromStatus: String? = null,
    val toStatus: String = "",
    val changedByType: String? = null,
    val note: String? = null,
    val createdAt: String = "",
)

@Serializable data class UpdateOrderStatusRequest(val status: String, val note: String? = null)

@Serializable
data class CreateOrderRequest(
    val branchId: String,
    val tableId: String? = null,
    val type: String? = null,
    val guestCount: Int? = null,
    val notes: String? = null,
    val idempotencyKey: String,
    val items: List<CreateOrderLine>,
)

@Serializable
data class CreateOrderLine(
    val menuItemId: String,
    val quantity: Int,
    val variantId: String? = null,
    val modifierIds: List<String>? = null,
    val specialInstructions: String? = null,
)

// ── Kitchen ──────────────────────────────────────────────────────────────────

@Serializable
data class KitchenStationDto(
    val id: String,
    val name: String = "",
    val code: String = "",
    val isActive: Boolean = true,
    val branch: BranchRefDto? = null,
    @SerialName("_count") val count: StationCountDto? = null,
)

@Serializable data class StationCountDto(val kitchenTickets: Int = 0)

@Serializable
data class KitchenTicketDto(
    val id: String,
    val branchId: String = "",
    val orderId: String = "",
    val stationId: String = "",
    val ticketNumber: String = "",
    val status: String = "QUEUED",
    val priority: String = "NORMAL",
    val notes: String? = null,
    val dueAt: String? = null,
    val createdAt: String = "",
    val startedAt: String? = null,
    val readyAt: String? = null,
    val completedAt: String? = null,
    val station: StationRefDto? = null,
    val order: TicketOrderDto? = null,
    val items: List<TicketItemDto> = emptyList(),
)

@Serializable data class StationRefDto(val id: String = "", val name: String = "", val code: String? = null)

@Serializable
data class TicketOrderDto(
    val id: String = "",
    val orderNumber: String = "",
    val type: String = "DINE_IN",
    val source: String? = null,
    val status: String = "",
    val tableId: String? = null,
    val guestName: String? = null,
    val guestCount: Int? = null,
    val notes: String? = null,
    val createdAt: String? = null,
    val table: TableRefDto? = null,
    val waiter: PersonDto? = null,
)

@Serializable
data class TicketItemDto(
    val id: String = "",
    val nameSnapshot: String = "",
    val quantity: Int = 1,
    val modifiersText: String? = null,
    val specialInstructions: String? = null,
    val status: String = "PENDING",
)

@Serializable data class UpdateTicketStatusRequest(val status: String)
@Serializable data class UpdateTicketPriorityRequest(val priority: String)

// ── POS: registers, shifts, bills ────────────────────────────────────────────

@Serializable
data class RegisterDto(
    val id: String,
    val branchId: String = "",
    val branchName: String = "",
    val name: String = "",
    val code: String = "",
    val isActive: Boolean = true,
    val openShift: ShiftDto? = null,
)

@Serializable
data class ShiftDto(
    val id: String,
    val status: String = "OPEN",
    val branchId: String = "",
    val branchName: String = "",
    val registerId: String = "",
    val registerName: String = "",
    val registerCode: String = "",
    val cashierId: String = "",
    val cashierName: String = "",
    val openingFloatMinor: Long = 0,
    val expectedCashMinor: Long = 0,
    val countedCashMinor: Long? = null,
    val varianceMinor: Long? = null,
    val cashPaymentsMinor: Long = 0,
    val cashRefundsMinor: Long = 0,
    val nonCashExpectedMinor: Long = 0,
    val paymentsCount: Int = 0,
    val refundsCount: Int = 0,
    val methods: List<ShiftMethodDto> = emptyList(),
    val reconciliationRecords: List<ReconciliationDto> = emptyList(),
    val notes: String? = null,
    val openedAt: String? = null,
    val closedAt: String? = null,
)

@Serializable
data class ShiftMethodDto(
    val methodKind: String = "",
    val label: String = "",
    val openingFloatMinor: Long = 0,
    val paymentsMinor: Long = 0,
    val refundsMinor: Long = 0,
    val expectedMinor: Long = 0,
    val countedMinor: Long? = null,
    val varianceMinor: Long? = null,
    val paymentsCount: Int = 0,
    val refundsCount: Int = 0,
)

@Serializable
data class ReconciliationDto(
    val id: String = "",
    val methodKind: String = "",
    val expectedMinor: Long = 0,
    val countedMinor: Long = 0,
    val varianceMinor: Long = 0,
    val notes: String? = null,
    val reconciledAt: String? = null,
)

@Serializable
data class OpenShiftRequest(
    val branchId: String,
    val registerId: String,
    val openingFloatMinor: Long,
    val notes: String? = null,
)

@Serializable data class ShiftMethodCountRequest(val methodKind: String, val countedMinor: Long)

@Serializable
data class CloseShiftRequest(
    val countedCashMinor: Long,
    val methodCounts: List<ShiftMethodCountRequest>? = null,
    val notes: String? = null,
)

@Serializable
data class BillsPageDto(
    val total: Int = 0,
    val page: Int = 1,
    val pageSize: Int = 20,
    val rows: List<BillSummaryDto> = emptyList(),
)

@Serializable
data class BillSummaryDto(
    val id: String,
    val orderNumber: String = "",
    val status: String = "",
    val type: String = "DINE_IN",
    val source: String = "",
    val branchId: String = "",
    val branchName: String = "",
    val tableId: String? = null,
    val tableName: String? = null,
    val guestName: String? = null,
    val waiterName: String? = null,
    val currency: String = "ETB",
    val subtotalMinor: Long = 0,
    val discountMinor: Long = 0,
    val serviceChargeMinor: Long = 0,
    val taxMinor: Long = 0,
    val totalMinor: Long = 0,
    val paidMinor: Long = 0,
    val refundedMinor: Long = 0,
    val dueMinor: Long = 0,
    val isSettled: Boolean = false,
    val itemCount: Int = 0,
    val paymentCount: Int = 0,
    val createdAt: String? = null,
    val updatedAt: String? = null,
)

@Serializable data class ApplyDiscountRequest(val amountMinor: Long, val reason: String? = null)
@Serializable data class SplitItemRequest(val orderItemId: String, val quantity: Int)
@Serializable data class SplitBillRequest(val items: List<SplitItemRequest>)

@Serializable
data class SplitBillResponse(
    val original: OrderDto? = null,
    val split: OrderDto? = null,
)

// ── Payments, providers, refunds, receipts ───────────────────────────────────

@Serializable
data class ProviderDto(
    val code: String,
    val label: String = "",
    val kind: String = "",
    val mode: String = "",
    val description: String = "",
    val pendingHint: String = "",
    val isBuiltIn: Boolean = false,
    val isEnabled: Boolean = false,
    val isConfigured: Boolean = false,
    val isConnected: Boolean = false,
    val available: Boolean = false,
    val availabilityReason: String? = null,
)

@Serializable
data class CreatePaymentRequest(
    val orderId: String,
    val methodKind: String,
    val amountMinor: Long,
    val amountTenderedMinor: Long? = null,
    val reference: String? = null,
    val notes: String? = null,
    val idempotencyKey: String,
)

@Serializable
data class PaymentDto(
    val id: String,
    val orderId: String = "",
    val shiftId: String? = null,
    val methodKind: String = "",
    val status: String = "PENDING",
    val amountMinor: Long = 0,
    val currency: String = "ETB",
    val amountTenderedMinor: Long? = null,
    val changeMinor: Long? = null,
    val reference: String = "",
    val providerTransactionId: String? = null,
    val providerReference: String? = null,
    val verifiedAt: String? = null,
    val verifiedSource: String? = null,
    val failureReason: String? = null,
    val refundedMinor: Long = 0,
    val createdAt: String? = null,
    val updatedAt: String? = null,
    val order: PaymentOrderDto? = null,
    val provider: ProviderRefDto? = null,
    val createdBy: PersonDto? = null,
    val refunds: List<RefundDto> = emptyList(),
    val receipts: List<ReceiptSummaryDto> = emptyList(),
)

@Serializable
data class PaymentOrderDto(
    val id: String = "",
    val orderNumber: String = "",
    val status: String = "",
    val totalMinor: Long = 0,
    val paidMinor: Long = 0,
    val refundedMinor: Long = 0,
    val branchId: String = "",
    val tableId: String? = null,
    val table: TableRefDto? = null,
)

@Serializable data class ProviderRefDto(val id: String = "", val code: String = "", val name: String = "", val kind: String = "")

@Serializable data class CancelPaymentRequest(val reason: String? = null)

@Serializable
data class RefundDto(
    val id: String = "",
    val paymentId: String = "",
    val orderId: String = "",
    val amountMinor: Long = 0,
    val reason: String? = null,
    val status: String = "PENDING",
    val createdAt: String? = null,
)

@Serializable data class CreateRefundRequest(val paymentId: String, val amountMinor: Long, val reason: String)

@Serializable
data class PaymentsPageDto(
    val total: Int = 0,
    val page: Int = 1,
    val pageSize: Int = 20,
    val rows: List<PaymentDto> = emptyList(),
)

/** Payments + receipts for one order, used by staff without POS terminal access (e.g. reception). */
@Serializable
data class BillExtrasDto(
    val payments: List<PaymentDto> = emptyList(),
    val receipts: List<ReceiptSummaryDto> = emptyList(),
)

@Serializable
data class ReceiptsPageDto(
    val total: Int = 0,
    val page: Int = 1,
    val pageSize: Int = 20,
    val rows: List<ReceiptSummaryDto> = emptyList(),
)

@Serializable
data class ReceiptSummaryDto(
    val id: String = "",
    val receiptNumber: String = "",
    val type: String = "PAYMENT",
    val totalMinor: Long = 0,
    val issuedAt: String? = null,
)

@Serializable
data class ReceiptDto(
    val id: String,
    val receiptNumber: String = "",
    val type: String = "PAYMENT",
    val currency: String = "ETB",
    val subtotalMinor: Long = 0,
    val discountMinor: Long = 0,
    val serviceMinor: Long = 0,
    val taxMinor: Long = 0,
    val totalMinor: Long = 0,
    val snapshot: ReceiptSnapshotDto = ReceiptSnapshotDto(),
    val issuedAt: String? = null,
    val branch: BranchRefDto? = null,
    val order: ReceiptOrderRefDto? = null,
    val payment: ReceiptPaymentRefDto? = null,
    val issuedBy: PersonDto? = null,
)

@Serializable data class ReceiptOrderRefDto(val id: String = "", val orderNumber: String = "")
@Serializable data class ReceiptPaymentRefDto(val id: String = "", val reference: String = "", val methodKind: String = "", val status: String = "")

@Serializable
data class ReceiptSnapshotDto(
    val type: String = "PAYMENT",
    val items: List<ReceiptItemSnapshot> = emptyList(),
    val order: ReceiptOrderSnapshot? = null,
    val totals: ReceiptTotalsSnapshot? = null,
    val payment: ReceiptPaymentSnapshot? = null,
    val refund: ReceiptRefundSnapshot? = null,
    val business: ReceiptBusinessSnapshot? = null,
    val issuedAt: String? = null,
)

@Serializable
data class ReceiptItemSnapshot(
    val name: String = "",
    val variant: String? = null,
    val quantity: Int = 0,
    val modifiersText: String? = null,
    val lineTotalMinor: Long = 0,
    val unitPriceMinor: Long? = null,
)

@Serializable
data class ReceiptOrderSnapshot(
    val id: String = "",
    val type: String? = null,
    val table: String? = null,
    val status: String? = null,
    val currency: String? = null,
    val guestName: String? = null,
    val orderNumber: String = "",
)

@Serializable
data class ReceiptTotalsSnapshot(
    val dueMinor: Long? = null,
    val taxMinor: Long = 0,
    val paidMinor: Long = 0,
    val totalMinor: Long = 0,
    val discountMinor: Long = 0,
    val subtotalMinor: Long = 0,
    val serviceChargeMinor: Long = 0,
)

@Serializable
data class ReceiptPaymentSnapshot(
    val id: String = "",
    val reference: String = "",
    val methodKind: String = "",
    val verifiedAt: String? = null,
    val amountMinor: Long = 0,
    val changeMinor: Long? = null,
    val methodLabel: String = "",
    val verifiedSource: String? = null,
    val providerReference: String? = null,
    val amountTenderedMinor: Long? = null,
    val providerTransactionId: String? = null,
)

@Serializable
data class ReceiptRefundSnapshot(
    val id: String? = null,
    val reference: String? = null,
    val amountMinor: Long = 0,
    val reason: String? = null,
    val processedAt: String? = null,
    val processedBy: String? = null,
)

// ── Guest payment requests ───────────────────────────────────────────────────

@Serializable
data class PaymentRequestChannelDto(
    val code: String = "",
    val label: String = "",
    val accountNumber: String = "",
    val accountName: String? = null,
    val bankName: String? = null,
    val instructions: String? = null,
)

@Serializable
data class PaymentRequestProofDocDto(
    val id: String = "",
    val fileName: String = "",
    val mimeType: String = "",
    val sizeBytes: Long = 0,
    val checksum: String? = null,
    val createdAt: String? = null,
)

@Serializable
data class PaymentRequestOrderDto(
    val id: String = "",
    val orderNumber: String = "",
    val status: String = "",
    val branchId: String = "",
    val tableId: String? = null,
    val totalMinor: Long = 0,
    val paidMinor: Long = 0,
    val currency: String = "ETB",
    val table: TableRefDto? = null,
)

/**
 * The cashier sends the bill to the guest's phone with the business's Telebirr / CBE Birr / BOA / bank
 * account numbers; the guest pays; the cashier marks the money received; the waiter photographs the
 * guest's transaction as proof.
 */
@Serializable
data class PaymentRequestDto(
    val id: String,
    val branchId: String = "",
    val orderId: String = "",
    val amountMinor: Long = 0,
    val currency: String = "ETB",
    val status: String = "SENT",
    val channels: List<PaymentRequestChannelDto> = emptyList(),
    val note: String? = null,
    val sentAt: String? = null,
    val paymentId: String? = null,
    val receivedAt: String? = null,
    val receiveNote: String? = null,
    val proofUploadedAt: String? = null,
    val proofNote: String? = null,
    val cancelledAt: String? = null,
    val cancelReason: String? = null,
    val hasProof: Boolean = false,
    val proofUrl: String? = null,
    val requestedBy: PersonDto? = null,
    val receivedBy: PersonDto? = null,
    val proofUploadedBy: PersonDto? = null,
    val payment: PaymentDto? = null,
    val proofDocument: PaymentRequestProofDocDto? = null,
    val order: PaymentRequestOrderDto? = null,
    val createdAt: String? = null,
    val updatedAt: String? = null,
) {
    val isOpen: Boolean get() = status == "SENT" || status == "PROOF_SUBMITTED"
    val channelCodes: List<String> get() = channels.map { it.code }
}

@Serializable
data class PaymentRequestsPageDto(
    val total: Int = 0,
    val page: Int = 1,
    val pageSize: Int = 10,
    val rows: List<PaymentRequestDto> = emptyList(),
)

@Serializable data class CreateGuestPaymentRequest(val orderId: String, val note: String? = null)
@Serializable data class ReceiveGuestPaymentRequest(val methodKind: String, val transactionRef: String, val note: String? = null)
@Serializable data class UploadGuestPaymentProofRequest(val imageBase64: String, val mimeType: String, val note: String? = null)
@Serializable data class CancelGuestPaymentRequest(val reason: String? = null)

@Serializable
data class ReceiptBusinessSnapshot(
    val name: String = "",
    val phone: String? = null,
    val branch: String? = null,
    val address: String? = null,
)

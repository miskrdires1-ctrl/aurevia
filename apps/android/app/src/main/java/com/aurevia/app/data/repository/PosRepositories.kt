package com.aurevia.app.data.repository

import com.aurevia.app.core.result.apiCall
import com.aurevia.app.data.cache.Loaded
import com.aurevia.app.data.cache.OfflineCache
import com.aurevia.app.data.cache.load
import com.aurevia.app.data.cache.map
import com.aurevia.app.data.remote.ApiProvider
import com.aurevia.app.data.remote.AppJson
import com.aurevia.app.data.remote.ApplyDiscountRequest
import com.aurevia.app.data.remote.BillExtrasDto
import com.aurevia.app.data.remote.BillsPageDto
import com.aurevia.app.data.remote.CancelGuestPaymentRequest
import com.aurevia.app.data.remote.CancelPaymentRequest
import com.aurevia.app.data.remote.CloseShiftRequest
import com.aurevia.app.data.remote.CreateGuestPaymentRequest
import com.aurevia.app.data.remote.CreatePaymentRequest
import com.aurevia.app.data.remote.CreateRefundRequest
import com.aurevia.app.data.remote.OpenShiftRequest
import com.aurevia.app.data.remote.OrderDto
import com.aurevia.app.data.remote.PaymentDto
import com.aurevia.app.data.remote.PaymentRequestDto
import com.aurevia.app.data.remote.ProviderDto
import com.aurevia.app.data.remote.ReceiveGuestPaymentRequest
import com.aurevia.app.data.remote.ReceiptDto
import com.aurevia.app.data.remote.RefundDto
import com.aurevia.app.data.remote.RegisterDto
import com.aurevia.app.data.remote.ShiftDto
import com.aurevia.app.data.remote.SplitBillRequest
import com.aurevia.app.data.remote.SplitBillResponse
import com.aurevia.app.data.remote.SplitItemRequest
import com.aurevia.app.data.remote.UploadGuestPaymentProofRequest
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import javax.inject.Inject
import javax.inject.Singleton

@Serializable
data class CachedShift(val shift: ShiftDto? = null)

enum class BillFilter(val title: String, val query: String) {
    OPEN("Open", "open"),
    SETTLED("Settled", "settled"),
    ALL("All", "all"),
}

@Singleton
class PosRepository @Inject constructor(
    private val apiProvider: ApiProvider,
    private val cache: OfflineCache,
) {
    suspend fun loadRegisters(branchId: String): Loaded<List<RegisterDto>> =
        cache.load("registers:$branchId", ListSerializer(RegisterDto.serializer())) {
            apiProvider.api().registers(branchId)
        }

    suspend fun loadCurrentShift(branchId: String): Loaded<ShiftDto?> =
        cache.load("shift:$branchId", CachedShift.serializer()) { CachedShift(fetchCurrentShift(branchId)) }
            .map { it.shift }

    private suspend fun fetchCurrentShift(branchId: String): ShiftDto? {
        val response = apiProvider.api().currentShiftRaw(branchId)
        val raw = response.body()?.use { it.string() }?.trim().orEmpty()
        if (raw.isEmpty() || raw == "null") return null
        return AppJson.json.decodeFromString(ShiftDto.serializer(), raw)
    }

    /** Opens a shift. Financial context — never queued offline. */
    suspend fun openShift(branchId: String, registerId: String, openingFloatMinor: Long, notes: String?): Result<ShiftDto> {
        val result = apiCall {
            apiProvider.api().openShift(OpenShiftRequest(branchId, registerId, openingFloatMinor, notes?.trim()?.ifBlank { null }))
        }
        result.onSuccess { invalidateShift(branchId) }
        return result
    }

    /** Closes the shift with counted totals. Financial context — never queued offline. */
    suspend fun closeShift(shiftId: String, branchId: String, request: CloseShiftRequest): Result<ShiftDto> {
        val result = apiCall { apiProvider.api().closeShift(shiftId, request) }
        result.onSuccess { invalidateShift(branchId) }
        return result
    }

    private suspend fun invalidateShift(branchId: String) {
        runCatching {
            cache.remove("shift:$branchId")
            cache.removeByPrefix("registers:")
        }
    }

    suspend fun loadBills(branchId: String, filter: BillFilter, search: String = "", page: Int = 1, pageSize: Int = 50): Loaded<BillsPageDto> {
        val query = search.trim()
        val key = "bills:$branchId:${filter.name}:${query.lowercase()}:$page:$pageSize"
        return cache.load(key, BillsPageDto.serializer()) {
            apiProvider.api().bills(
                branchId = branchId,
                status = filter.query,
                search = query.ifBlank { null },
                page = page,
                pageSize = pageSize,
            )
        }
    }

    suspend fun loadBill(orderId: String): Loaded<OrderDto> =
        cache.load("bill:$orderId", OrderDto.serializer()) { apiProvider.api().bill(orderId) }

    suspend fun applyDiscount(orderId: String, amountMinor: Long, reason: String?): Result<OrderDto> {
        val result = apiCall { apiProvider.api().applyDiscount(orderId, ApplyDiscountRequest(amountMinor, reason?.trim()?.ifBlank { null })) }
        result.onSuccess { bill ->
            runCatching {
                cache.putValue("bill:$orderId", OrderDto.serializer(), bill)
                cache.removeByPrefix("bills:")
                cache.removeByPrefix("orders:")
                cache.remove("order:$orderId")
            }
        }
        return result
    }

    suspend fun splitBill(orderId: String, lines: List<Pair<String, Int>>): Result<SplitBillResponse> {
        val result = apiCall { apiProvider.api().splitBill(orderId, SplitBillRequest(lines.map { SplitItemRequest(it.first, it.second) })) }
        result.onSuccess { split ->
            runCatching {
                split.original?.let { cache.putValue("bill:$orderId", OrderDto.serializer(), it) }
                split.split?.let { cache.putValue("bill:${it.id}", OrderDto.serializer(), it) }
                cache.removeByPrefix("bills:")
                cache.removeByPrefix("orders:")
                cache.remove("order:$orderId")
            }
        }
        return result
    }
}

@Singleton
class PaymentsRepository @Inject constructor(
    private val apiProvider: ApiProvider,
    private val cache: OfflineCache,
) {
    suspend fun loadProviders(): Loaded<List<ProviderDto>> =
        cache.load("providers", ListSerializer(ProviderDto.serializer())) { apiProvider.api().providers() }

    /**
     * Payments + receipts for one order via GET /payments?orderId and GET /receipts?orderId.
     * Used for staff without POS terminal access (e.g. reception), who still take payments.
     */
    suspend fun loadBillExtras(orderId: String): Loaded<BillExtrasDto> =
        cache.load("billextras:$orderId", BillExtrasDto.serializer()) {
            val payments = apiProvider.api().paymentsByOrder(orderId).rows
            val receipts = apiProvider.api().receiptsByOrder(orderId).rows
            BillExtrasDto(payments = payments, receipts = receipts)
        }

    /**
     * Records a payment with an idempotency key so a retried request can never double-charge.
     * Live only — payment actions are never queued while offline.
     */
    suspend fun createPayment(request: CreatePaymentRequest, idempotencyKey: String): Result<PaymentDto> {
        val result = apiCall { apiProvider.api().createPayment(idempotencyKey, request) }
        result.onSuccess { invalidateFinancialCaches(request.orderId) }
        return result
    }

    suspend fun cancelPendingPayment(paymentId: String, orderId: String, reason: String?): Result<PaymentDto> {
        val result = apiCall { apiProvider.api().cancelPayment(paymentId, CancelPaymentRequest(reason?.trim()?.ifBlank { null })) }
        result.onSuccess { invalidateFinancialCaches(orderId) }
        return result
    }

    suspend fun requestRefund(paymentId: String, orderId: String, amountMinor: Long, reason: String): Result<RefundDto> {
        val result = apiCall { apiProvider.api().createRefund(CreateRefundRequest(paymentId, amountMinor, reason.trim())) }
        result.onSuccess { invalidateFinancialCaches(orderId) }
        return result
    }

    // ── Guest payment requests (live only — never cached, never queued) ──────

    suspend fun loadPaymentRequests(orderId: String): Result<List<PaymentRequestDto>> =
        apiCall { apiProvider.api().paymentRequests(orderId, pageSize = 10).rows }

    /** Sends the bill with the enabled Telebirr / CBE Birr / BOA / bank accounts to the guest's phone. */
    suspend fun sendPaymentRequest(orderId: String, note: String?): Result<PaymentRequestDto> {
        val result = apiCall { apiProvider.api().sendPaymentRequest(CreateGuestPaymentRequest(orderId, note?.trim()?.ifBlank { null })) }
        result.onSuccess { invalidateFinancialCaches(orderId) }
        return result
    }

    /** Cashier confirms the guest's money arrived; the server records and verifies the payment. */
    suspend fun receivePaymentRequest(
        requestId: String,
        orderId: String,
        methodKind: String,
        transactionRef: String,
        note: String?,
    ): Result<PaymentRequestDto> {
        val result = apiCall {
            apiProvider.api().receivePaymentRequest(requestId, ReceiveGuestPaymentRequest(methodKind, transactionRef.trim(), note?.trim()?.ifBlank { null }))
        }
        result.onSuccess { invalidateFinancialCaches(orderId) }
        return result
    }

    suspend fun cancelPaymentRequest(requestId: String, orderId: String, reason: String?): Result<PaymentRequestDto> {
        val result = apiCall { apiProvider.api().cancelGuestPaymentRequest(requestId, CancelGuestPaymentRequest(reason?.trim()?.ifBlank { null })) }
        result.onSuccess { invalidateFinancialCaches(orderId) }
        return result
    }

    /** Waiter uploads the photo of the guest's transaction as base64 JPEG/PNG/WebP. */
    suspend fun uploadPaymentProof(requestId: String, orderId: String, imageBase64: String, mimeType: String, note: String?): Result<PaymentRequestDto> {
        val result = apiCall {
            apiProvider.api().uploadPaymentProof(requestId, UploadGuestPaymentProofRequest(imageBase64, mimeType, note?.trim()?.ifBlank { null }))
        }
        result.onSuccess { invalidateFinancialCaches(orderId) }
        return result
    }

    suspend fun loadPaymentProof(requestId: String): Result<ByteArray> =
        apiCall { apiProvider.api().paymentProof(requestId).use { it.bytes() } }

    private suspend fun invalidateFinancialCaches(orderId: String) {
        runCatching {
            cache.remove("bill:$orderId")
            cache.remove("order:$orderId")
            cache.remove("billextras:$orderId")
            cache.removeByPrefix("bills:")
            cache.removeByPrefix("orders:")
            cache.removeByPrefix("shift:")
            cache.removeByPrefix("registers:")
        }
    }
}

@Singleton
class ReceiptsRepository @Inject constructor(
    private val apiProvider: ApiProvider,
    private val cache: OfflineCache,
) {
    suspend fun loadReceipt(receiptId: String): Loaded<ReceiptDto> =
        cache.load("receipt:$receiptId", ReceiptDto.serializer()) { apiProvider.api().receipt(receiptId) }
}

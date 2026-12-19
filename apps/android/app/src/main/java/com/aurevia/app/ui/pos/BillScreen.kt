package com.aurevia.app.ui.pos

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Payments
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.aurevia.app.core.money.Money
import com.aurevia.app.core.network.NetworkMonitor
import com.aurevia.app.core.result.ApiException
import com.aurevia.app.data.cache.Loaded
import com.aurevia.app.data.remote.BillExtrasDto
import com.aurevia.app.data.remote.CreatePaymentRequest
import com.aurevia.app.data.remote.OrderDto
import com.aurevia.app.data.remote.PaymentDto
import com.aurevia.app.data.remote.ProviderDto
import com.aurevia.app.data.remote.ReceiptSummaryDto
import com.aurevia.app.data.repository.OrdersRepository
import com.aurevia.app.data.repository.PaymentsRepository
import com.aurevia.app.data.repository.PosRepository
import com.aurevia.app.data.session.SessionManager
import com.aurevia.app.data.session.SessionState
import com.aurevia.app.domain.OrderFlow
import com.aurevia.app.domain.Perms
import com.aurevia.app.ui.components.AmountKeyboardOptions
import com.aurevia.app.ui.components.AmountRow
import com.aurevia.app.ui.components.AppTextField
import com.aurevia.app.ui.components.Banner
import com.aurevia.app.ui.components.BrandTopBar
import com.aurevia.app.ui.components.ErrorState
import com.aurevia.app.ui.components.LoadingState
import com.aurevia.app.ui.components.OfflineNotice
import com.aurevia.app.ui.components.PillChip
import com.aurevia.app.ui.components.PrimaryButton
import com.aurevia.app.ui.components.QtyStepper
import com.aurevia.app.ui.components.SecondaryButton
import com.aurevia.app.ui.components.SectionCard
import com.aurevia.app.ui.components.StatusPill
import com.aurevia.app.ui.components.Tone
import com.aurevia.app.ui.components.orderStatusTone
import com.aurevia.app.ui.components.paymentStatusTone
import com.aurevia.app.ui.theme.BrandDark
import com.aurevia.app.ui.theme.BrandMuted
import com.aurevia.app.ui.theme.BrandText
import com.aurevia.app.ui.theme.BrandWarm
import com.aurevia.app.ui.theme.BrandWarm2
import com.aurevia.app.ui.theme.Danger100
import com.aurevia.app.ui.theme.Danger600
import com.aurevia.app.ui.theme.Info100
import com.aurevia.app.ui.theme.Info600
import com.aurevia.app.ui.theme.Neutral100
import com.aurevia.app.ui.theme.Neutral600
import com.aurevia.app.ui.theme.OutlineLight
import com.aurevia.app.ui.theme.Success100
import com.aurevia.app.ui.theme.Success600
import com.aurevia.app.ui.theme.SurfaceLight
import com.aurevia.app.ui.theme.Warning100
import com.aurevia.app.ui.theme.Warning600
import com.aurevia.app.util.TimeFmt
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

data class BillUiState(
    val orderId: String = "",
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val error: String? = null,
    val extrasError: String? = null,
    val cachedAt: Long? = null,
    val online: Boolean = true,
    val currency: String = "ETB",
    val branchName: String = "",
    val order: OrderDto? = null,
    val payments: List<PaymentDto> = emptyList(),
    val receipts: List<ReceiptSummaryDto> = emptyList(),
    val dueMinor: Long = 0,
    val isSettled: Boolean = false,
    val canPay: Boolean = false,
    val canRefund: Boolean = false,
    val canDiscount: Boolean = false,
    val allowDiscount: Boolean = false,
    val allowSplit: Boolean = false,
    val providers: List<ProviderDto> = emptyList(),
    val providersLoading: Boolean = false,
    val providersError: String? = null,
    val busy: Boolean = false,
    val actionError: String? = null,
    val message: String? = null,
    val paymentSheet: Boolean = false,
    val paymentResult: PaymentDto? = null,
    val cancelTarget: PaymentDto? = null,
    val discountDialog: Boolean = false,
    val splitSheet: Boolean = false,
    val refundTarget: PaymentDto? = null,
    val splitResult: OrderDto? = null,
) {
    val modalOpen: Boolean
        get() = paymentSheet || splitSheet || discountDialog || cancelTarget != null || refundTarget != null
}

@HiltViewModel
class BillViewModel @Inject constructor(
    savedStateHandle: SavedStateHandle,
    session: SessionManager,
    private val posRepo: PosRepository,
    private val ordersRepo: OrdersRepository,
    private val paymentsRepo: PaymentsRepository,
    network: NetworkMonitor,
) : ViewModel() {
    private val orderId: String = savedStateHandle.get<String>("orderId") ?: ""
    private val _state = MutableStateFlow(BillUiState(orderId = orderId))
    val state: StateFlow<BillUiState> = _state.asStateFlow()

    private var canUsePos = false
    private var payKey: String? = null
    private var payFingerprint: String? = null

    init {
        val active = session.state.value as? SessionState.Active
        if (active != null) {
            val p = active.profile
            canUsePos = p.has(Perms.POS_USE)
            _state.update {
                it.copy(
                    canPay = p.has(Perms.PAYMENTS_CREATE),
                    canRefund = p.has(Perms.POS_REFUND),
                    canDiscount = p.has(Perms.POS_DISCOUNT),
                    currency = p.currency,
                    branchName = p.branch(active.branchId)?.name.orEmpty(),
                )
            }
        }
        viewModelScope.launch {
            network.isOnline.collect { on ->
                val wasOffline = !_state.value.online
                _state.update { it.copy(online = on) }
                if (on && wasOffline && !_state.value.loading) refresh()
            }
        }
        viewModelScope.launch { reload(silent = false) }
        if (active?.profile?.has(Perms.PAYMENTS_CREATE) == true) loadProviders()
    }

    private suspend fun reload(silent: Boolean) {
        val s = _state.value
        if (s.orderId.isBlank()) {
            _state.update { it.copy(loading = false, error = "This bill link is missing its order reference.") }
            return
        }
        if (!silent) _state.update { it.copy(loading = true, error = null) }
        val orderResult = runCatching { if (canUsePos) posRepo.loadBill(s.orderId) else ordersRepo.loadOrder(s.orderId) }
        val orderLoaded = orderResult.getOrNull()
        if (orderLoaded == null) {
            val ex = orderResult.exceptionOrNull() as? ApiException
            _state.update {
                it.copy(
                    loading = false,
                    refreshing = false,
                    online = if (ex?.kind?.isConnectivity == true) false else it.online,
                    error = if (it.order == null) {
                        if (ex?.kind?.isConnectivity == true) {
                            "You're offline and this bill isn't saved on this device yet. Connect once to load it."
                        } else {
                            ex?.message ?: "Couldn't load the bill."
                        }
                    } else {
                        null
                    },
                )
            }
            return
        }
        var extras: BillExtrasDto? = null
        var extrasError: String? = null
        if (!canUsePos) {
            val extrasResult = runCatching { paymentsRepo.loadBillExtras(s.orderId) }
            extras = extrasResult.getOrNull()?.data
            extrasResult.exceptionOrNull()?.let { e ->
                extrasError = (e as? ApiException)?.message ?: "Payments and receipts couldn't be loaded."
            }
        }
        val order = orderLoaded.data
        val payments = if (canUsePos) order.payments else extras?.payments.orEmpty()
        val receipts = if (canUsePos) order.receipts else extras?.receipts.orEmpty()
        val due = if (canUsePos) (order.dueMinor ?: order.balanceDueMinor) else (order.totalMinor - order.paidMinor).coerceAtLeast(0)
        val settled = if (canUsePos) order.settled else (due <= 0 && order.status != "CANCELLED")
        val cachedAt = (orderLoaded as? Loaded.Cached)?.cachedAt
        _state.update {
            it.copy(
                loading = false,
                refreshing = false,
                error = null,
                extrasError = extrasError,
                order = order,
                payments = payments,
                receipts = receipts,
                dueMinor = due,
                isSettled = settled,
                allowDiscount = canUsePos && order.canDiscount == true && it.canDiscount,
                allowSplit = canUsePos && order.canSplit == true,
                cachedAt = cachedAt,
                currency = order.currency.ifBlank { it.currency },
            )
        }
    }

    fun refresh() {
        if (_state.value.refreshing) return
        viewModelScope.launch {
            _state.update { it.copy(refreshing = true) }
            reload(silent = true)
            if (_state.value.providers.isEmpty() && _state.value.canPay) loadProviders()
        }
    }

    fun loadProviders() {
        viewModelScope.launch {
            _state.update { it.copy(providersLoading = true, providersError = null) }
            try {
                val res = paymentsRepo.loadProviders()
                _state.update { it.copy(providersLoading = false, providers = res.data, providersError = null) }
            } catch (e: Exception) {
                val ex = e as? ApiException
                _state.update {
                    it.copy(
                        providersLoading = false,
                        online = if (ex?.kind?.isConnectivity == true) false else it.online,
                        providersError = if (ex?.kind?.isConnectivity == true) {
                            "You're offline and payment methods aren't saved on this device yet."
                        } else {
                            ex?.message ?: "Couldn't load payment methods."
                        },
                    )
                }
            }
        }
    }

    fun consumeMessage() = _state.update { it.copy(message = null) }
    fun dismissActionError() = _state.update { it.copy(actionError = null) }

    fun openPaymentSheet() = _state.update { it.copy(paymentSheet = true, actionError = null) }
    fun dismissPaymentSheet() {
        if (!_state.value.busy) _state.update { it.copy(paymentSheet = false, actionError = null) }
    }
    fun dismissPaymentResult() = _state.update { it.copy(paymentResult = null) }

    fun openCancelPayment(payment: PaymentDto) = _state.update { it.copy(cancelTarget = payment, actionError = null) }
    fun dismissCancelPayment() {
        if (!_state.value.busy) _state.update { it.copy(cancelTarget = null, actionError = null) }
    }

    fun openRefund(payment: PaymentDto) = _state.update { it.copy(refundTarget = payment, actionError = null) }
    fun dismissRefund() {
        if (!_state.value.busy) _state.update { it.copy(refundTarget = null, actionError = null) }
    }

    fun openDiscount() = _state.update { it.copy(discountDialog = true, actionError = null) }
    fun dismissDiscount() {
        if (!_state.value.busy) _state.update { it.copy(discountDialog = false, actionError = null) }
    }

    fun openSplit() = _state.update { it.copy(splitSheet = true, actionError = null) }
    fun dismissSplit() {
        if (!_state.value.busy) _state.update { it.copy(splitSheet = false, actionError = null) }
    }
    fun dismissSplitResult() = _state.update { it.copy(splitResult = null) }

    private fun invalidatePayKey() {
        payKey = null
        payFingerprint = null
    }

    fun createPayment(methodKind: String, amountMinor: Long, tenderedMinor: Long?, reference: String?, notes: String?) {
        val s = _state.value
        if (s.busy) return
        if (!s.online) {
            _state.update { it.copy(actionError = "You're offline. Payments need a live connection and are never queued — nothing was charged.") }
            return
        }
        if (!s.canPay) {
            _state.update { it.copy(actionError = "Your role can't take payments.") }
            return
        }
        if (methodKind.isBlank()) {
            _state.update { it.copy(actionError = "Choose a payment method.") }
            return
        }
        if (amountMinor <= 0) {
            _state.update { it.copy(actionError = "Amount must be more than 0.") }
            return
        }
        if (amountMinor > s.dueMinor) {
            _state.update { it.copy(actionError = "Amount can't exceed the balance due (${Money.format(s.dueMinor, s.currency)}).") }
            return
        }
        if (methodKind == "CASH") {
            if (tenderedMinor == null) {
                _state.update { it.copy(actionError = "Enter the cash received.") }
                return
            }
            if (tenderedMinor < amountMinor) {
                _state.update { it.copy(actionError = "Cash received can't be less than the amount.") }
                return
            }
        }
        val fingerprint = listOf(
            s.orderId,
            methodKind,
            amountMinor.toString(),
            (if (methodKind == "CASH") tenderedMinor else null)?.toString().orEmpty(),
            reference?.trim().orEmpty(),
        ).joinToString("|")
        if (payKey == null || payFingerprint != fingerprint) {
            payKey = UUID.randomUUID().toString()
            payFingerprint = fingerprint
        }
        val key = payKey ?: UUID.randomUUID().toString()
        val request = CreatePaymentRequest(
            orderId = s.orderId,
            methodKind = methodKind,
            amountMinor = amountMinor,
            amountTenderedMinor = if (methodKind == "CASH") tenderedMinor else null,
            reference = reference?.trim()?.ifBlank { null },
            notes = notes?.trim()?.ifBlank { null },
            idempotencyKey = key,
        )
        viewModelScope.launch {
            _state.update { it.copy(busy = true, actionError = null, message = null) }
            paymentsRepo.createPayment(request, key).fold(
                onSuccess = { payment ->
                    invalidatePayKey()
                    _state.update {
                        it.copy(
                            busy = false,
                            paymentSheet = false,
                            paymentResult = payment,
                            actionError = null,
                            message = when (payment.status) {
                                "COMPLETED" -> "Payment of ${Money.format(payment.amountMinor, payment.currency.ifBlank { it.currency })} recorded."
                                "PENDING" -> "Payment of ${Money.format(payment.amountMinor, payment.currency.ifBlank { it.currency })} recorded as pending — it settles once verified."
                                else -> "Payment is ${OrderFlow.paymentStatusLabel(payment.status).lowercase()}."
                            },
                        )
                    }
                    reload(silent = true)
                },
                onFailure = { e ->
                    val ex = e as? ApiException
                    if (ex == null || !ex.kind.isConnectivity) invalidatePayKey()
                    _state.update {
                        it.copy(
                            busy = false,
                            online = if (ex?.kind?.isConnectivity == true) false else it.online,
                            actionError = if (ex?.kind?.isConnectivity == true) {
                                "Connection lost while recording the payment — it wasn't confirmed. Tap again to retry safely; the same payment key is reused so you can't charge twice."
                            } else {
                                ex?.message ?: "Couldn't record the payment."
                            },
                        )
                    }
                },
            )
        }
    }

    fun cancelPendingPayment(payment: PaymentDto, reason: String) {
        val s = _state.value
        if (s.busy) return
        if (!s.online) {
            _state.update { it.copy(actionError = "You're offline. Cancelling a pending payment needs a live connection and is never queued.") }
            return
        }
        if (!s.canPay) {
            _state.update { it.copy(actionError = "Your role can't take payments.") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(busy = true, actionError = null, message = null) }
            paymentsRepo.cancelPendingPayment(payment.id, s.orderId, reason.trim().ifBlank { null }).fold(
                onSuccess = {
                    _state.update { it.copy(busy = false, cancelTarget = null, message = "Pending payment cancelled.") }
                    reload(silent = true)
                },
                onFailure = { e ->
                    val ex = e as? ApiException
                    _state.update {
                        it.copy(
                            busy = false,
                            online = if (ex?.kind?.isConnectivity == true) false else it.online,
                            actionError = ex?.message ?: "Couldn't cancel the payment.",
                        )
                    }
                },
            )
        }
    }

    fun applyDiscount(amountMinor: Long, reason: String) {
        val s = _state.value
        if (s.busy) return
        val order = s.order ?: return
        if (!s.online) {
            _state.update { it.copy(actionError = "You're offline. Discounts need a live connection and are never queued — nothing was changed.") }
            return
        }
        if (!s.canDiscount || !s.allowDiscount) {
            _state.update { it.copy(actionError = "Discounts aren't allowed on this bill.") }
            return
        }
        if (amountMinor < 0 || amountMinor > order.subtotalMinor) {
            _state.update { it.copy(actionError = "Discount must be between 0 and the subtotal (${Money.format(order.subtotalMinor, s.currency)}).") }
            return
        }
        if (amountMinor > 0 && reason.trim().length < 3) {
            _state.update { it.copy(actionError = "Give a short reason for the discount.") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(busy = true, actionError = null, message = null) }
            posRepo.applyDiscount(s.orderId, amountMinor, reason.trim().ifBlank { null }).fold(
                onSuccess = {
                    _state.update { st ->
                        st.copy(
                            busy = false,
                            discountDialog = false,
                            message = if (amountMinor == 0L) "Discount removed." else "Discount applied — the server recalculated the bill.",
                        )
                    }
                    reload(silent = true)
                },
                onFailure = { e ->
                    val ex = e as? ApiException
                    _state.update {
                        it.copy(
                            busy = false,
                            online = if (ex?.kind?.isConnectivity == true) false else it.online,
                            actionError = ex?.message ?: "Couldn't apply the discount.",
                        )
                    }
                },
            )
        }
    }

    fun splitBill(lines: List<Pair<String, Int>>) {
        val s = _state.value
        if (s.busy) return
        val order = s.order ?: return
        if (!s.online) {
            _state.update { it.copy(actionError = "You're offline. Splitting a bill needs a live connection and is never queued — nothing was changed.") }
            return
        }
        if (!s.allowSplit) {
            _state.update { it.copy(actionError = "This bill can't be split right now.") }
            return
        }
        val qtyById = order.items.associate { it.id to it.quantity }
        val cleaned = lines.filter { it.second > 0 }
        if (cleaned.isEmpty()) {
            _state.update { it.copy(actionError = "Select at least one item to move to the new bill.") }
            return
        }
        if (cleaned.any { (id, q) -> q > (qtyById[id] ?: 0) }) {
            _state.update { it.copy(actionError = "You can't move more than what's on the bill.") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(busy = true, actionError = null, message = null) }
            posRepo.splitBill(s.orderId, cleaned).fold(
                onSuccess = { resp ->
                    _state.update {
                        it.copy(
                            busy = false,
                            splitSheet = false,
                            splitResult = resp.split,
                            message = resp.split?.let { sp -> "Bill split — new bill ${sp.orderNumber} created." } ?: "Bill split.",
                        )
                    }
                    reload(silent = true)
                },
                onFailure = { e ->
                    val ex = e as? ApiException
                    _state.update {
                        it.copy(
                            busy = false,
                            online = if (ex?.kind?.isConnectivity == true) false else it.online,
                            actionError = ex?.message ?: "Couldn't split the bill.",
                        )
                    }
                },
            )
        }
    }

    fun requestRefund(payment: PaymentDto, amountMinor: Long, reason: String) {
        val s = _state.value
        if (s.busy) return
        if (!s.online) {
            _state.update { it.copy(actionError = "You're offline. Refund requests need a live connection and are never queued.") }
            return
        }
        if (!s.canRefund) {
            _state.update { it.copy(actionError = "Your role can't request refunds.") }
            return
        }
        val refundable = (payment.amountMinor - payment.refundedMinor).coerceAtLeast(0)
        if (amountMinor <= 0 || amountMinor > refundable) {
            _state.update { it.copy(actionError = "Refund must be between 0.01 and ${Money.format(refundable, s.currency)}.") }
            return
        }
        if (reason.trim().length < 3) {
            _state.update { it.copy(actionError = "Give a short reason for the refund.") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(busy = true, actionError = null, message = null) }
            paymentsRepo.requestRefund(payment.id, s.orderId, amountMinor, reason.trim()).fold(
                onSuccess = {
                    _state.update { it.copy(busy = false, refundTarget = null, message = "Refund request submitted — it's reviewed before any money moves.") }
                    reload(silent = true)
                },
                onFailure = { e ->
                    val ex = e as? ApiException
                    _state.update {
                        it.copy(
                            busy = false,
                            online = if (ex?.kind?.isConnectivity == true) false else it.online,
                            actionError = ex?.message ?: "Couldn't submit the refund request.",
                        )
                    }
                },
            )
        }
    }
}

@Composable
fun BillScreen(
    onBack: () -> Unit,
    onOpenReceipt: (String) -> Unit,
    onOpenBill: (String) -> Unit,
    vm: BillViewModel = hiltViewModel(),
) {
    val state by vm.state.collectAsState()
    val order = state.order

    Column(Modifier.fillMaxSize().background(BrandWarm)) {
        BrandTopBar(
            title = order?.orderNumber?.let { "Bill $it" } ?: "Bill",
            subtitle = listOfNotNull(
                state.branchName.takeIf { it.isNotBlank() },
                order?.let { OrderFlow.orderTypeLabel(it.type) },
                order?.let { OrderFlow.orderStatusLabel(it.status) },
            ).joinToString(" · ").ifBlank { null },
            onBack = onBack,
            actions = {
                IconButton(onClick = { vm.refresh() }, enabled = !state.refreshing && !state.loading) {
                    Icon(Icons.Outlined.Refresh, contentDescription = "Refresh bill", tint = Color.White)
                }
            },
        )
        if (state.cachedAt != null) OfflineNotice(cachedAt = state.cachedAt)
        if (!state.online) {
            Banner(
                text = "You're offline. Payments, discounts, splits and refunds need a live connection — they are never queued.",
                tone = Tone(Warning100, Warning600),
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
            )
        }
        state.message?.let { msg ->
            Banner(
                text = msg,
                tone = Tone(Success100, Success600),
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                actionLabel = "Dismiss",
                onAction = vm::consumeMessage,
            )
        }
        state.extrasError?.let { err ->
            Banner(
                text = "Payments and receipts couldn't be loaded: $err",
                tone = Tone(Warning100, Warning600),
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
            )
        }
        if (state.actionError != null && !state.modalOpen) {
            Banner(
                text = state.actionError ?: "",
                tone = Tone(Danger100, Danger600),
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                actionLabel = "Dismiss",
                onAction = vm::dismissActionError,
            )
        }

        when {
            state.loading && order == null -> LoadingState("Loading bill…")
            state.error != null && order == null -> ErrorState(message = state.error ?: "", onRetry = { vm.refresh() })
            order == null -> LoadingState("Loading bill…")
            else -> LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item(key = "header") { BillHeaderCard(order, state.currency) }
                item(key = "totals") { BillTotalsCard(order, state) }
                item(key = "actions") {
                    BillActionsCard(
                        state = state,
                        order = order,
                        onPay = vm::openPaymentSheet,
                        onDiscount = vm::openDiscount,
                        onSplit = vm::openSplit,
                    )
                }
                item(key = "payments") {
                    PaymentsCard(state = state, onCancel = vm::openCancelPayment, onRefund = vm::openRefund)
                }
                item(key = "receipts") { ReceiptsCard(state.receipts, onOpenReceipt) }
                item(key = "foot") {
                    Text(
                        "Totals are calculated and stored by the server. This screen never computes final charges.",
                        style = MaterialTheme.typography.labelSmall,
                        color = BrandMuted,
                        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                    )
                }
            }
        }
    }

    if (state.paymentSheet && order != null) {
        PaymentSheet(
            state = state,
            onDismiss = vm::dismissPaymentSheet,
            onRetryProviders = vm::loadProviders,
            onSubmit = vm::createPayment,
        )
    }
    state.paymentResult?.let { payment ->
        PaymentResultDialog(
            payment = payment,
            currency = payment.currency.ifBlank { state.currency },
            providers = state.providers,
            fallbackReceipt = state.receipts.firstOrNull(),
            dueMinor = state.dueMinor,
            isSettled = state.isSettled,
            onDismiss = vm::dismissPaymentResult,
            onOpenReceipt = { id ->
                vm.dismissPaymentResult()
                onOpenReceipt(id)
            },
        )
    }
    if (state.discountDialog && order != null) {
        DiscountDialog(
            state = state,
            subtotalMinor = order.subtotalMinor,
            currentDiscountMinor = order.discountMinor,
            currentReason = order.discountReason,
            onDismiss = vm::dismissDiscount,
            onConfirm = vm::applyDiscount,
        )
    }
    if (state.splitSheet && order != null) {
        SplitSheet(
            state = state,
            order = order,
            onDismiss = vm::dismissSplit,
            onConfirm = vm::splitBill,
        )
    }
    state.splitResult?.let { split ->
        SplitResultDialog(
            split = split,
            original = state.order,
            currency = state.currency,
            onDismiss = vm::dismissSplitResult,
            onOpenBill = { id ->
                vm.dismissSplitResult()
                onOpenBill(id)
            },
        )
    }
    state.cancelTarget?.let { payment ->
        CancelPaymentDialog(
            state = state,
            payment = payment,
            onDismiss = vm::dismissCancelPayment,
            onConfirm = { reason -> vm.cancelPendingPayment(payment, reason) },
        )
    }
    state.refundTarget?.let { payment ->
        RefundDialog(
            state = state,
            payment = payment,
            currency = state.currency,
            onDismiss = vm::dismissRefund,
            onConfirm = { amount, reason -> vm.requestRefund(payment, amount, reason) },
        )
    }
}

@Composable
private fun CardDivider() {
    Box(Modifier.fillMaxWidth().padding(vertical = 8.dp).height(1.dp).background(OutlineLight))
}

@Composable
private fun MetaRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Text(label, style = MaterialTheme.typography.bodySmall, color = BrandMuted, modifier = Modifier.width(74.dp))
        Text(value, style = MaterialTheme.typography.bodySmall, color = BrandText, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
    }
}

@Composable
private fun BillHeaderCard(order: OrderDto, currency: String) {
    SectionCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(order.orderNumber.ifBlank { "Order" }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = BrandText)
                Text(
                    listOfNotNull(
                        OrderFlow.orderTypeLabel(order.type),
                        OrderFlow.orderSourceLabel(order.source).takeIf { order.source.isNotBlank() },
                    ).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall,
                    color = BrandMuted,
                )
            }
            StatusPill(OrderFlow.orderStatusLabel(order.status), orderStatusTone(order.status))
        }
        Spacer(Modifier.height(8.dp))
        order.table?.name?.takeIf { it.isNotBlank() }?.let { MetaRow("Table", it) }
        order.guestName?.takeIf { it.isNotBlank() }?.let { MetaRow("Guest", it) }
        order.guestCount?.let { MetaRow("Guests", it.toString()) }
        order.waiter?.fullName?.takeIf { it.isNotBlank() }?.let { MetaRow("Waiter", it) }
        val placed = order.placedAt ?: order.createdAt
        if (placed != null) MetaRow("Placed", TimeFmt.full(placed))
        if (!order.notes.isNullOrBlank()) MetaRow("Notes", order.notes ?: "")
        if (order.status == "CANCELLED" && !order.cancelReason.isNullOrBlank()) MetaRow("Cancelled", order.cancelReason ?: "")
    }
}

@Composable
private fun BillTotalsCard(order: OrderDto, state: BillUiState) {
    val currency = order.currency.ifBlank { state.currency }
    SectionCard(title = "Bill") {
        AmountRow("Subtotal", Money.format(order.subtotalMinor, currency))
        if (order.discountMinor > 0) {
            AmountRow("Discount", "-${Money.format(order.discountMinor, currency)}", valueColor = Success600)
            if (!order.discountReason.isNullOrBlank()) {
                Text("Reason: ${order.discountReason}", style = MaterialTheme.typography.labelSmall, color = BrandMuted, modifier = Modifier.padding(bottom = 4.dp))
            }
        }
        if (order.serviceChargeMinor > 0) AmountRow("Service charge", Money.format(order.serviceChargeMinor, currency))
        AmountRow("Tax", Money.format(order.taxMinor, currency))
        CardDivider()
        AmountRow("Total", Money.format(order.totalMinor, currency), bold = true)
        AmountRow("Paid", Money.format(order.paidMinor, currency), valueColor = if (order.paidMinor > 0) Success600 else BrandMuted)
        if (order.refundedMinor > 0) AmountRow("Refunded", "-${Money.format(order.refundedMinor, currency)}", valueColor = Danger600)
        CardDivider()
        if (state.isSettled) {
            Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Balance due", style = MaterialTheme.typography.titleMedium, color = BrandText, modifier = Modifier.weight(1f))
                StatusPill("Settled · ${Money.format(0, currency)} due", Tone(Success100, Success600))
            }
        } else {
            AmountRow(
                "Balance due",
                Money.format(state.dueMinor, currency),
                bold = true,
                valueColor = if (state.dueMinor > 0) Warning600 else BrandMuted,
            )
        }
    }
}

@Composable
private fun BillActionsCard(
    state: BillUiState,
    order: OrderDto,
    onPay: () -> Unit,
    onDiscount: () -> Unit,
    onSplit: () -> Unit,
) {
    val active = order.status != "CANCELLED"
    val canTakePayment = state.dueMinor > 0 && state.canPay && active
    val canDiscount = state.allowDiscount && state.canDiscount && active
    val canSplit = state.allowSplit

    SectionCard(title = "Actions") {
        if (!canTakePayment && !canDiscount && !canSplit) {
            Text(
                when {
                    !active -> "This order was cancelled — no further billing actions are available."
                    state.isSettled -> "This bill is fully settled. No further billing actions are needed."
                    !state.canPay -> "Your role can view this bill but can't take payments or change it."
                    else -> "No billing actions are available on this bill right now."
                },
                style = MaterialTheme.typography.bodyMedium,
                color = BrandMuted,
            )
            return@SectionCard
        }
        if (canTakePayment) {
            PrimaryButton(
                text = "Take payment · ${Money.format(state.dueMinor, state.currency)}",
                onClick = onPay,
                modifier = Modifier.fillMaxWidth(),
                enabled = state.online && !state.busy,
                icon = Icons.Outlined.Payments,
            )
        }
        if (canDiscount || canSplit) {
            if (canTakePayment) Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (canDiscount) {
                    SecondaryButton(
                        text = if (order.discountMinor > 0) "Edit discount" else "Add discount",
                        onClick = onDiscount,
                        modifier = Modifier.weight(1f),
                        enabled = state.online && !state.busy,
                    )
                }
                if (canSplit) {
                    SecondaryButton(
                        text = "Split bill",
                        onClick = onSplit,
                        modifier = Modifier.weight(1f),
                        enabled = state.online && !state.busy,
                    )
                }
            }
        }
        Text(
            if (!state.online) {
                "Billing actions need a live connection and are never queued."
            } else {
                "Payments are recorded on the server and receipts are issued automatically. Financial actions are never queued offline."
            },
            style = MaterialTheme.typography.labelSmall,
            color = if (!state.online) Warning600 else BrandMuted,
            modifier = Modifier.padding(top = 8.dp),
        )
    }
}

@Composable
private fun PaymentsCard(
    state: BillUiState,
    onCancel: (PaymentDto) -> Unit,
    onRefund: (PaymentDto) -> Unit,
) {
    SectionCard(title = "Payments") {
        if (state.payments.isEmpty()) {
            Text("No payments recorded on this bill yet.", style = MaterialTheme.typography.bodyMedium, color = BrandMuted)
            return@SectionCard
        }
        state.payments.forEachIndexed { index, payment ->
            if (index > 0) CardDivider()
            val provider = state.providers.firstOrNull { it.code == payment.methodKind }
            val label = posMethodLabel(payment.methodKind, provider?.label)
            val refundable = (payment.amountMinor - payment.refundedMinor).coerceAtLeast(0)
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = BrandText)
                        Text(
                            listOfNotNull(
                                payment.reference.takeIf { it.isNotBlank() },
                                payment.createdAt?.let { TimeFmt.clock(it) },
                                payment.createdBy?.fullName?.takeIf { it.isNotBlank() },
                            ).joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                            color = BrandMuted,
                        )
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text(Money.format(payment.amountMinor, payment.currency.ifBlank { state.currency }), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = BrandText)
                        Spacer(Modifier.height(3.dp))
                        StatusPill(OrderFlow.paymentStatusLabel(payment.status), paymentStatusTone(payment.status))
                    }
                }
                if (payment.amountTenderedMinor != null) {
                    Spacer(Modifier.height(6.dp))
                    AmountRow("Cash received", Money.format(payment.amountTenderedMinor, payment.currency.ifBlank { state.currency }))
                    AmountRow("Change given", Money.format(payment.changeMinor ?: 0, payment.currency.ifBlank { state.currency }))
                }
                if (payment.status == "PENDING") {
                    val hint = provider?.pendingHint?.takeIf { it.isNotBlank() }
                        ?: "This payment is pending verification. The bill settles only after it is verified."
                    Spacer(Modifier.height(6.dp))
                    Banner(hint, Tone(Info100, Info600))
                }
                if (payment.status == "COMPLETED" && (payment.verifiedAt != null || payment.verifiedSource != null || payment.providerReference != null)) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        listOfNotNull(
                            payment.verifiedSource?.replace('_', ' ')?.let { "Verified via $it" },
                            payment.verifiedAt?.let { "at ${TimeFmt.clock(it)}" },
                            payment.providerReference?.let { "ref $it" },
                        ).joinToString(" "),
                        style = MaterialTheme.typography.labelSmall,
                        color = BrandMuted,
                    )
                }
                if (!payment.failureReason.isNullOrBlank()) {
                    Spacer(Modifier.height(6.dp))
                    Text("Failure reason: ${payment.failureReason}", style = MaterialTheme.typography.bodySmall, color = Danger600)
                }
                if (payment.refunds.isNotEmpty()) {
                    Spacer(Modifier.height(6.dp))
                    payment.refunds.forEach { refund ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(
                                    "Refund · ${refund.reason.orEmpty().ifBlank { "No reason given" }}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = BrandText,
                                    fontWeight = FontWeight.Medium,
                                )
                                Text(OrderFlow.refundStatusLabel(refund.status), style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                            }
                            Text("-${Money.format(refund.amountMinor, payment.currency.ifBlank { state.currency })}", style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold, color = Danger600)
                        }
                    }
                }
                val showCancel = payment.status == "PENDING" && state.canPay
                val showRefund = payment.status == "COMPLETED" && state.canRefund && refundable > 0
                if (showCancel || showRefund) {
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (showCancel) {
                            SecondaryButton(
                                text = "Cancel pending",
                                onClick = { onCancel(payment) },
                                modifier = Modifier.weight(1f),
                                enabled = state.online && !state.busy,
                                contentColor = Danger600,
                                borderColor = Danger600.copy(alpha = 0.5f),
                            )
                        }
                        if (showRefund) {
                            SecondaryButton(
                                text = "Request refund",
                                onClick = { onRefund(payment) },
                                modifier = Modifier.weight(1f),
                                enabled = state.online && !state.busy,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ReceiptsCard(receipts: List<ReceiptSummaryDto>, onOpenReceipt: (String) -> Unit) {
    SectionCard(title = "Receipts") {
        if (receipts.isEmpty()) {
            Text("Receipts appear here as soon as a payment is recorded.", style = MaterialTheme.typography.bodyMedium, color = BrandMuted)
            return@SectionCard
        }
        receipts.forEachIndexed { index, receipt ->
            if (index > 0) CardDivider()
            Row(
                modifier = Modifier.fillMaxWidth().clickable { onOpenReceipt(receipt.id) }.padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(receipt.receiptNumber.ifBlank { "Receipt" }, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText)
                    Text(
                        listOfNotNull(
                            receiptTypeLabel(receipt.type),
                            receipt.issuedAt?.let { TimeFmt.clock(it) },
                        ).joinToString(" · "),
                        style = MaterialTheme.typography.labelSmall,
                        color = BrandMuted,
                    )
                }
                Text(Money.format(receipt.totalMinor), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText)
                Spacer(Modifier.width(10.dp))
                Text("View", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = BrandDark)
            }
        }
    }
}

fun receiptTypeLabel(type: String): String = when (type) {
    "PAYMENT" -> "Payment receipt"
    "REFUND" -> "Refund receipt"
    "SPLIT" -> "Split bill receipt"
    else -> type.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PaymentSheet(
    state: BillUiState,
    onDismiss: () -> Unit,
    onRetryProviders: () -> Unit,
    onSubmit: (String, Long, Long?, String?, String?) -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val available = remember(state.providers) { state.providers.filter { it.available } }
    var selectedCode by rememberSaveable(state.providers) {
        mutableStateOf(available.firstOrNull { it.code == "CASH" }?.code ?: available.firstOrNull()?.code ?: "")
    }
    var amountText by rememberSaveable { mutableStateOf(Money.formatPlain(state.dueMinor)) }
    var tenderedText by rememberSaveable { mutableStateOf(Money.formatPlain(state.dueMinor)) }
    var lastAmount by remember { mutableStateOf(Money.formatPlain(state.dueMinor)) }
    var reference by rememberSaveable { mutableStateOf("") }
    var notes by rememberSaveable { mutableStateOf("") }
    var localError by remember { mutableStateOf<String?>(null) }

    val selected = available.firstOrNull { it.code == selectedCode }
    val isCash = selectedCode == "CASH"
    val amount = Money.parseToMinor(amountText)
    val tendered = Money.parseToMinor(tenderedText)
    val change = if (isCash && amount != null && tendered != null && tendered >= amount) tendered - amount else null

    ModalBottomSheet(
        onDismissRequest = { if (!state.busy) onDismiss() },
        sheetState = sheetState,
        containerColor = SurfaceLight,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp)
                .padding(bottom = 16.dp)
                .navigationBarsPadding()
                .imePadding(),
        ) {
            Text("Take payment", style = MaterialTheme.typography.headlineSmall, color = BrandText)
            Text(
                "Balance due ${Money.format(state.dueMinor, state.currency)}",
                style = MaterialTheme.typography.bodySmall,
                color = BrandMuted,
            )
            Spacer(Modifier.height(12.dp))

            when {
                state.providersLoading && state.providers.isEmpty() -> LoadingState("Loading payment methods…")
                state.providersError != null && state.providers.isEmpty() -> {
                    Banner(
                        text = state.providersError,
                        tone = Tone(Danger100, Danger600),
                        actionLabel = "Retry",
                        onAction = onRetryProviders,
                    )
                }
                else -> {
                    Text("Payment method", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = BrandText)
                    Spacer(Modifier.height(4.dp))
                    state.providers.forEach { p ->
                        val usable = p.available
                        val isSelected = p.code == selectedCode && usable
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 3.dp)
                                .clickable(enabled = usable && !state.busy) {
                                    selectedCode = p.code
                                    localError = null
                                },
                            color = if (isSelected) BrandWarm else SurfaceLight,
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(1.dp, if (isSelected) BrandDark else OutlineLight),
                        ) {
                            Row(Modifier.padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                                RadioButton(
                                    selected = isSelected,
                                    onClick = null,
                                    enabled = usable && !state.busy,
                                    colors = RadioButtonDefaults.colors(selectedColor = BrandDark),
                                )
                                Column(Modifier.weight(1f)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(
                                            p.label.ifBlank { posMethodLabel(p.code) },
                                            style = MaterialTheme.typography.bodyMedium,
                                            fontWeight = FontWeight.SemiBold,
                                            color = if (usable) BrandText else BrandMuted,
                                        )
                                        if (!usable) {
                                            Spacer(Modifier.width(6.dp))
                                            StatusPill("Not available", Tone(Neutral100, Neutral600))
                                        }
                                    }
                                    Text(
                                        if (usable) p.description.ifBlank { p.pendingHint } else (p.availabilityReason ?: "Not available right now."),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = BrandMuted,
                                    )
                                }
                            }
                        }
                    }

                    if (available.isEmpty() && state.providers.isNotEmpty()) {
                        Spacer(Modifier.height(8.dp))
                        Banner(
                            text = "No payment method is available right now. An administrator can enable one in the web console under Finance → Payment methods.",
                            tone = Tone(Neutral100, Neutral600),
                        )
                    }

                    if (available.isNotEmpty()) {
                        Spacer(Modifier.height(10.dp))
                        AppTextField(
                            value = amountText,
                            onValueChange = { v ->
                                if (v.length <= 14) {
                                    if (tenderedText == lastAmount) tenderedText = v
                                    lastAmount = v
                                    amountText = v
                                    localError = null
                                }
                            },
                            label = "Amount to charge (${state.currency})",
                            placeholder = Money.formatPlain(state.dueMinor),
                            enabled = !state.busy,
                            keyboardOptions = AmountKeyboardOptions,
                        )
                        if (isCash) {
                            Spacer(Modifier.height(8.dp))
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Cash received", style = MaterialTheme.typography.labelMedium, color = BrandMuted, modifier = Modifier.weight(1f))
                                PillChip(
                                    text = "Exact amount",
                                    selected = tenderedText == amountText,
                                    onClick = {
                                        tenderedText = amountText
                                        localError = null
                                    },
                                    enabled = !state.busy,
                                )
                            }
                            Spacer(Modifier.height(6.dp))
                            AppTextField(
                                value = tenderedText,
                                onValueChange = { v ->
                                    if (v.length <= 14) {
                                        tenderedText = v
                                        localError = null
                                    }
                                },
                                label = "Cash received (${state.currency})",
                                enabled = !state.busy,
                                keyboardOptions = AmountKeyboardOptions,
                            )
                            when {
                                change != null -> Text(
                                    "Change to give: ${Money.format(change, state.currency)}",
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = Success600,
                                    modifier = Modifier.padding(top = 4.dp),
                                )
                                amount != null && amount > 0 && tendered != null && tendered < amount -> Text(
                                    "Cash received is less than the amount due by ${Money.format(amount - tendered, state.currency)}.",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = Danger600,
                                    modifier = Modifier.padding(top = 4.dp),
                                )
                            }
                        } else if (selected?.code == "BANK_TRANSFER") {
                            Spacer(Modifier.height(8.dp))
                            AppTextField(
                                value = reference,
                                onValueChange = {
                                    if (it.length <= 80) {
                                        reference = it
                                        localError = null
                                    }
                                },
                                label = "Transfer reference",
                                placeholder = "Bank slip or transaction reference",
                                enabled = !state.busy,
                            )
                            if (!selected.pendingHint.isNullOrBlank()) {
                                Spacer(Modifier.height(6.dp))
                                Banner(selected.pendingHint, Tone(Info100, Info600))
                            }
                        }

                        Spacer(Modifier.height(8.dp))
                        AppTextField(
                            value = notes,
                            onValueChange = { if (it.length <= 240) notes = it },
                            label = "Notes (optional)",
                            enabled = !state.busy,
                        )

                        val shownError = localError ?: state.actionError
                        if (shownError != null) {
                            Spacer(Modifier.height(8.dp))
                            Banner(shownError, Tone(Danger100, Danger600))
                        }
                        if (!state.online) {
                            Spacer(Modifier.height(8.dp))
                            Banner(
                                "You're offline. Payments need a live connection and are never queued — nothing was charged.",
                                Tone(Warning100, Warning600),
                            )
                        }
                        Spacer(Modifier.height(12.dp))
                        val amountLabel = amount?.takeIf { it > 0 }?.let { Money.format(it, state.currency) }
                        val methodWord = selected?.label?.lowercase()?.ifBlank { "payment" } ?: "payment"
                        PrimaryButton(
                            text = if (amountLabel != null) "Record $methodWord · $amountLabel" else "Record payment",
                            onClick = {
                                val parsedAmount = Money.parseToMinor(amountText)
                                val parsedTendered = Money.parseToMinor(tenderedText)
                                when {
                                    selected == null -> localError = "Choose a payment method."
                                    parsedAmount == null -> localError = "Enter the amount as a number, e.g. 250.00."
                                    parsedAmount <= 0 -> localError = "Amount must be more than 0."
                                    parsedAmount > state.dueMinor -> localError = "Amount can't exceed the balance due (${Money.format(state.dueMinor, state.currency)})."
                                    isCash && parsedTendered == null -> localError = "Enter the cash received."
                                    isCash && parsedTendered != null && parsedTendered < parsedAmount -> localError = "Cash received can't be less than the amount."
                                    else -> {
                                        localError = null
                                        onSubmit(selected.code, parsedAmount, if (isCash) parsedTendered else null, reference, notes)
                                    }
                                }
                            },
                            modifier = Modifier.fillMaxWidth(),
                            enabled = state.online && !state.busy,
                            loading = state.busy,
                            icon = Icons.Outlined.Payments,
                        )
                        Spacer(Modifier.height(6.dp))
                        Text(
                            "If the connection drops while sending, tapping the button again reuses the same payment key so the charge can't be duplicated.",
                            style = MaterialTheme.typography.labelSmall,
                            color = BrandMuted,
                        )
                        Spacer(Modifier.height(8.dp))
                        SecondaryButton(text = "Cancel", onClick = onDismiss, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
                    }
                }
            }
        }
    }
}

@Composable
private fun PaymentResultDialog(
    payment: PaymentDto,
    currency: String,
    providers: List<ProviderDto>,
    fallbackReceipt: ReceiptSummaryDto?,
    dueMinor: Long,
    isSettled: Boolean,
    onDismiss: () -> Unit,
    onOpenReceipt: (String) -> Unit,
) {
    val provider = providers.firstOrNull { it.code == payment.methodKind }
    val label = posMethodLabel(payment.methodKind, provider?.label)
    val receipt = payment.receipts.firstOrNull() ?: fallbackReceipt
    val completed = payment.status == "COMPLETED"
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = SurfaceLight,
        title = {
            Text(
                when {
                    completed -> "Payment recorded"
                    payment.status == "PENDING" -> "Payment pending"
                    else -> "Payment ${OrderFlow.paymentStatusLabel(payment.status).lowercase()}"
                },
                color = BrandText,
            )
        },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = BrandText, modifier = Modifier.weight(1f))
                    StatusPill(OrderFlow.paymentStatusLabel(payment.status), paymentStatusTone(payment.status))
                }
                Spacer(Modifier.height(8.dp))
                AmountRow("Amount", Money.format(payment.amountMinor, currency))
                if (payment.amountTenderedMinor != null) {
                    AmountRow("Cash received", Money.format(payment.amountTenderedMinor, currency))
                    AmountRow("Change to give", Money.format(payment.changeMinor ?: 0, currency), bold = true, valueColor = Success600)
                }
                if (payment.reference.isNotBlank()) AmountRow("Reference", payment.reference)
                if (payment.status == "PENDING") {
                    Spacer(Modifier.height(8.dp))
                    Banner(
                        provider?.pendingHint?.takeIf { it.isNotBlank() }
                            ?: "This payment is pending verification. The bill settles only after it is verified.",
                        Tone(Info100, Info600),
                    )
                }
                Spacer(Modifier.height(8.dp))
                if (isSettled) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Balance due", style = MaterialTheme.typography.bodyMedium, color = BrandMuted, modifier = Modifier.weight(1f))
                        StatusPill("Settled", Tone(Success100, Success600))
                    }
                } else {
                    AmountRow("Balance due", Money.format(dueMinor, currency), bold = true, valueColor = Warning600)
                }
                Spacer(Modifier.height(8.dp))
                if (receipt != null) {
                    Banner("Receipt ${receipt.receiptNumber} issued.", Tone(Success100, Success600))
                } else if (completed) {
                    Text(
                        "Receipts for this bill are listed under Receipts below.",
                        style = MaterialTheme.typography.labelSmall,
                        color = BrandMuted,
                    )
                }
            }
        },
        confirmButton = {
            if (receipt != null) {
                PrimaryButton(text = "View receipt", onClick = { onOpenReceipt(receipt.id) })
            } else {
                PrimaryButton(text = "Done", onClick = onDismiss)
            }
        },
        dismissButton = if (receipt != null) {
            { SecondaryButton(text = "Done", onClick = onDismiss) }
        } else {
            null
        },
    )
}

@Composable
private fun DiscountDialog(
    state: BillUiState,
    subtotalMinor: Long,
    currentDiscountMinor: Long,
    currentReason: String?,
    onDismiss: () -> Unit,
    onConfirm: (Long, String) -> Unit,
) {
    var amountText by rememberSaveable { mutableStateOf(if (currentDiscountMinor > 0) Money.formatPlain(currentDiscountMinor) else "") }
    var reason by rememberSaveable { mutableStateOf(currentReason.orEmpty()) }
    var localError by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = { if (!state.busy) onDismiss() },
        containerColor = SurfaceLight,
        title = { Text("Discount", color = BrandText) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(
                    "Subtotal ${Money.format(subtotalMinor, state.currency)}. Enter 0 to remove an existing discount. The server recalculates service charge, tax and the total.",
                    style = MaterialTheme.typography.bodySmall,
                    color = BrandMuted,
                )
                Spacer(Modifier.height(10.dp))
                AppTextField(
                    value = amountText,
                    onValueChange = { if (it.length <= 14) { amountText = it; localError = null } },
                    label = "Discount amount (${state.currency})",
                    placeholder = "0.00",
                    enabled = !state.busy,
                    keyboardOptions = AmountKeyboardOptions,
                )
                Spacer(Modifier.height(6.dp))
                AppTextField(
                    value = reason,
                    onValueChange = { if (it.length <= 120) { reason = it; localError = null } },
                    label = "Reason",
                    placeholder = "e.g. Loyalty guest, service delay",
                    enabled = !state.busy,
                )
                val shownError = localError ?: state.actionError
                if (shownError != null) {
                    Spacer(Modifier.height(8.dp))
                    Banner(shownError, Tone(Danger100, Danger600))
                }
                if (!state.online) {
                    Spacer(Modifier.height(8.dp))
                    Banner("You're offline. Discounts need a live connection and are never queued — nothing was changed.", Tone(Warning100, Warning600))
                }
            }
        },
        confirmButton = {
            PrimaryButton(
                text = "Apply",
                loading = state.busy,
                enabled = state.online && !state.busy,
                onClick = {
                    val amt = Money.parseToMinor(amountText.ifBlank { "0" })
                    when {
                        amt == null -> localError = "Enter the discount as an amount, e.g. 50 or 50.00."
                        amt > subtotalMinor -> localError = "Discount can't exceed the subtotal (${Money.format(subtotalMinor, state.currency)})."
                        amt > 0 && reason.trim().length < 3 -> localError = "Give a short reason for the discount (at least 3 characters)."
                        else -> {
                            localError = null
                            onConfirm(amt, reason)
                        }
                    }
                },
            )
        },
        dismissButton = {
            SecondaryButton(text = "Cancel", onClick = onDismiss, enabled = !state.busy)
        },
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SplitSheet(
    state: BillUiState,
    order: OrderDto,
    onDismiss: () -> Unit,
    onConfirm: (List<Pair<String, Int>>) -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val quantities = remember(order.id) {
        mutableStateMapOf<String, Int>().apply { order.items.forEach { put(it.id, 0) } }
    }
    val moveCount = order.items.sumOf { quantities[it.id] ?: 0 }
    ModalBottomSheet(
        onDismissRequest = { if (!state.busy) onDismiss() },
        sheetState = sheetState,
        containerColor = SurfaceLight,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp)
                .padding(bottom = 16.dp)
                .navigationBarsPadding()
                .imePadding(),
        ) {
            Text("Split bill", style = MaterialTheme.typography.headlineSmall, color = BrandText)
            Text(
                "Choose the items to move to a new unpaid bill. The original bill keeps the rest. The server computes both bills' totals.",
                style = MaterialTheme.typography.bodySmall,
                color = BrandMuted,
            )
            Spacer(Modifier.height(10.dp))
            if (order.items.isEmpty()) {
                Banner("This bill has no items to split.", Tone(Neutral100, Neutral600))
            }
            order.items.forEach { item ->
                val selectedQty = quantities[item.id] ?: 0
                Surface(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                    color = BrandWarm,
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Column(Modifier.padding(12.dp)) {
                        Row(verticalAlignment = Alignment.Top) {
                            Column(Modifier.weight(1f)) {
                                Text(
                                    item.nameSnapshot + (item.variantNameSnapshot?.let { " · $it" } ?: ""),
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = BrandText,
                                )
                                if (!item.modifiersText.isNullOrBlank()) {
                                    Text(item.modifiersText ?: "", style = MaterialTheme.typography.bodySmall, color = BrandMuted)
                                }
                                Text(
                                    "${Money.format(item.effectiveUnitMinor, state.currency)} each · ${item.quantity} on bill",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = BrandMuted,
                                    modifier = Modifier.padding(top = 2.dp),
                                )
                            }
                            if (selectedQty > 0) {
                                Text(
                                    Money.format(item.effectiveUnitMinor * selectedQty, state.currency),
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.Bold,
                                    color = BrandText,
                                )
                            }
                        }
                        Spacer(Modifier.height(6.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            QtyStepper(
                                value = selectedQty,
                                onChange = { quantities[item.id] = it },
                                min = 0,
                                max = item.quantity,
                                enabled = !state.busy,
                            )
                            Spacer(Modifier.weight(1f))
                            Text(
                                if (selectedQty == 0) "Not moved" else "Move $selectedQty of ${item.quantity}",
                                style = MaterialTheme.typography.labelSmall,
                                color = if (selectedQty == 0) BrandMuted else BrandText,
                                fontWeight = if (selectedQty == 0) FontWeight.Normal else FontWeight.SemiBold,
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            Text(
                "$moveCount item${if (moveCount == 1) "" else "s"} selected to move to the new bill",
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                color = BrandText,
            )
            val shownError = state.actionError
            if (shownError != null) {
                Spacer(Modifier.height(8.dp))
                Banner(shownError, Tone(Danger100, Danger600))
            }
            if (!state.online) {
                Spacer(Modifier.height(8.dp))
                Banner("You're offline. Splitting a bill needs a live connection — nothing was changed.", Tone(Warning100, Warning600))
            }
            Spacer(Modifier.height(12.dp))
            PrimaryButton(
                text = if (moveCount > 0) "Move $moveCount item${if (moveCount == 1) "" else "s"} to new bill" else "Move items to new bill",
                onClick = {
                    onConfirm(quantities.filter { it.value > 0 }.map { it.key to it.value })
                },
                modifier = Modifier.fillMaxWidth(),
                enabled = state.online && !state.busy && moveCount > 0,
                loading = state.busy,
            )
            Spacer(Modifier.height(8.dp))
            SecondaryButton(text = "Cancel", onClick = onDismiss, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun SplitResultDialog(
    split: OrderDto,
    original: OrderDto?,
    currency: String,
    onDismiss: () -> Unit,
    onOpenBill: (String) -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = SurfaceLight,
        title = { Text("Bill split", color = BrandText) },
        text = {
            Column {
                Text("New bill", style = MaterialTheme.typography.labelMedium, color = BrandMuted)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(split.orderNumber.ifBlank { "New bill" }, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = BrandText, modifier = Modifier.weight(1f))
                    Text(Money.format(split.totalMinor, split.currency.ifBlank { currency }), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = BrandText)
                }
                if (original != null) {
                    Spacer(Modifier.height(10.dp))
                    Text("Original bill", style = MaterialTheme.typography.labelMedium, color = BrandMuted)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(original.orderNumber.ifBlank { "Original bill" }, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText, modifier = Modifier.weight(1f))
                        Text(Money.format(original.totalMinor, original.currency.ifBlank { currency }), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText)
                    }
                }
                Spacer(Modifier.height(8.dp))
                Text(
                    "The new bill is unpaid and can be settled separately. The original bill stays open for the remaining items.",
                    style = MaterialTheme.typography.bodySmall,
                    color = BrandMuted,
                )
            }
        },
        confirmButton = {
            PrimaryButton(text = "Open new bill", onClick = { onOpenBill(split.id) })
        },
        dismissButton = {
            SecondaryButton(text = "Stay here", onClick = onDismiss)
        },
    )
}

@Composable
private fun CancelPaymentDialog(
    state: BillUiState,
    payment: PaymentDto,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var reason by rememberSaveable(payment.id) { mutableStateOf("") }
    val label = state.providers.firstOrNull { it.code == payment.methodKind }?.label ?: posMethodLabel(payment.methodKind)
    AlertDialog(
        onDismissRequest = { if (!state.busy) onDismiss() },
        containerColor = SurfaceLight,
        title = { Text("Cancel pending payment", color = BrandText) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(
                    "This stops the pending $label payment of ${Money.format(payment.amountMinor, payment.currency.ifBlank { state.currency })} from being completed. It can't be undone.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = BrandText,
                )
                Spacer(Modifier.height(10.dp))
                AppTextField(
                    value = reason,
                    onValueChange = { if (it.length <= 160) reason = it },
                    label = "Reason (optional)",
                    placeholder = "e.g. Transfer never arrived",
                    enabled = !state.busy,
                )
                if (state.actionError != null) {
                    Spacer(Modifier.height(8.dp))
                    Banner(state.actionError, Tone(Danger100, Danger600))
                }
                if (!state.online) {
                    Spacer(Modifier.height(8.dp))
                    Banner("You're offline. This needs a live connection and is never queued.", Tone(Warning100, Warning600))
                }
            }
        },
        confirmButton = {
            PrimaryButton(
                text = "Cancel payment",
                onClick = { onConfirm(reason) },
                loading = state.busy,
                enabled = state.online && !state.busy,
                containerColor = Danger600,
            )
        },
        dismissButton = {
            SecondaryButton(text = "Keep payment", onClick = onDismiss, enabled = !state.busy)
        },
    )
}

@Composable
private fun RefundDialog(
    state: BillUiState,
    payment: PaymentDto,
    currency: String,
    onDismiss: () -> Unit,
    onConfirm: (Long, String) -> Unit,
) {
    val refundable = (payment.amountMinor - payment.refundedMinor).coerceAtLeast(0)
    val label = state.providers.firstOrNull { it.code == payment.methodKind }?.label ?: posMethodLabel(payment.methodKind)
    var amountText by rememberSaveable(payment.id) { mutableStateOf(Money.formatPlain(refundable)) }
    var reason by rememberSaveable(payment.id) { mutableStateOf("") }
    var localError by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = { if (!state.busy) onDismiss() },
        containerColor = SurfaceLight,
        title = { Text("Request refund", color = BrandText) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(
                    "Refundable on this $label payment: ${Money.format(refundable, currency)}.",
                    style = MaterialTheme.typography.bodySmall,
                    color = BrandMuted,
                )
                Spacer(Modifier.height(10.dp))
                AppTextField(
                    value = amountText,
                    onValueChange = { if (it.length <= 14) { amountText = it; localError = null } },
                    label = "Refund amount ($currency)",
                    placeholder = "0.00",
                    enabled = !state.busy,
                    keyboardOptions = AmountKeyboardOptions,
                )
                Spacer(Modifier.height(6.dp))
                AppTextField(
                    value = reason,
                    onValueChange = { if (it.length <= 160) { reason = it; localError = null } },
                    label = "Reason",
                    placeholder = "e.g. Wrong dish served",
                    enabled = !state.busy,
                )
                Spacer(Modifier.height(8.dp))
                Banner(
                    "Refund requests are reviewed by a manager before processing. No money moves automatically.",
                    Tone(Info100, Info600),
                )
                val shownError = localError ?: state.actionError
                if (shownError != null) {
                    Spacer(Modifier.height(8.dp))
                    Banner(shownError, Tone(Danger100, Danger600))
                }
                if (!state.online) {
                    Spacer(Modifier.height(8.dp))
                    Banner("You're offline. Refund requests need a live connection and are never queued.", Tone(Warning100, Warning600))
                }
            }
        },
        confirmButton = {
            PrimaryButton(
                text = "Request refund",
                loading = state.busy,
                enabled = state.online && !state.busy && refundable > 0,
                onClick = {
                    val amt = Money.parseToMinor(amountText)
                    when {
                        amt == null -> localError = "Enter the refund amount as a number, e.g. 50 or 50.00."
                        amt <= 0 -> localError = "Refund amount must be more than 0."
                        amt > refundable -> localError = "Refund can't exceed the refundable amount (${Money.format(refundable, currency)})."
                        reason.trim().length < 3 -> localError = "Give a short reason for the refund (at least 3 characters)."
                        else -> {
                            localError = null
                            onConfirm(amt, reason)
                        }
                    }
                },
            )
        },
        dismissButton = {
            SecondaryButton(text = "Back", onClick = onDismiss, enabled = !state.busy)
        },
    )
}

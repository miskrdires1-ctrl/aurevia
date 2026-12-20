package com.aurevia.app.ui.orders

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.aurevia.app.core.money.Money
import com.aurevia.app.core.network.NetworkMonitor
import com.aurevia.app.core.result.ApiException
import com.aurevia.app.data.cache.Loaded
import com.aurevia.app.data.local.PendingActionEntity
import com.aurevia.app.data.queue.PendingKind
import com.aurevia.app.data.queue.PendingQueue
import com.aurevia.app.data.remote.OrderDto
import com.aurevia.app.data.remote.PaymentRequestDto
import com.aurevia.app.data.repository.OrdersRepository
import com.aurevia.app.data.repository.PaymentsRepository
import com.aurevia.app.data.session.SessionManager
import com.aurevia.app.data.session.SessionState
import com.aurevia.app.domain.OrderAction
import com.aurevia.app.domain.OrderFlow
import com.aurevia.app.domain.Perms
import com.aurevia.app.ui.components.AmountRow
import com.aurevia.app.ui.components.AppTextField
import com.aurevia.app.ui.components.Banner
import com.aurevia.app.ui.components.BrandTopBar
import com.aurevia.app.ui.components.ErrorState
import com.aurevia.app.ui.components.LoadingState
import com.aurevia.app.ui.components.OfflineNotice
import com.aurevia.app.ui.components.PrimaryButton
import com.aurevia.app.ui.components.SecondaryButton
import com.aurevia.app.ui.components.SectionCard
import com.aurevia.app.ui.components.StatusPill
import com.aurevia.app.ui.components.Tone
import com.aurevia.app.ui.components.orderStatusTone
import com.aurevia.app.ui.components.paymentRequestStatusLabel
import com.aurevia.app.ui.components.paymentRequestStatusTone
import com.aurevia.app.ui.components.ticketStatusTone
import com.aurevia.app.ui.theme.Amber100
import com.aurevia.app.ui.theme.Amber600
import com.aurevia.app.ui.theme.BrandDark
import com.aurevia.app.ui.theme.BrandGold
import com.aurevia.app.ui.theme.BrandMuted
import com.aurevia.app.ui.theme.BrandText
import com.aurevia.app.ui.theme.BrandWarm
import com.aurevia.app.ui.theme.BrandWarm2
import com.aurevia.app.ui.theme.Danger100
import com.aurevia.app.ui.theme.Danger600
import com.aurevia.app.ui.theme.OutlineLight
import com.aurevia.app.ui.theme.Success100
import com.aurevia.app.ui.theme.Success600
import com.aurevia.app.ui.theme.SurfaceLight
import com.aurevia.app.ui.theme.Warning100
import com.aurevia.app.ui.theme.Warning600
import com.aurevia.app.util.TimeFmt
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.roundToInt
import javax.inject.Inject

data class OrderDetailUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val order: OrderDto? = null,
    val cachedAt: Long? = null,
    val error: String? = null,
    val actionError: String? = null,
    val message: String? = null,
    val busyStatus: String? = null,
    val pending: List<PendingActionEntity> = emptyList(),
    val online: Boolean = true,
    val canUpdate: Boolean = false,
    val canCancel: Boolean = false,
    val canPay: Boolean = false,
    val showCancelDialog: Boolean = false,
    val branchName: String = "",
    // Guest payment requests: the waiter sees when the cashier marks the guest's money received, then photographs the transaction.
    val requests: List<PaymentRequestDto> = emptyList(),
    val proofBusy: Boolean = false,
    val proofError: String? = null,
)

@HiltViewModel
class OrderDetailViewModel @Inject constructor(
    savedStateHandle: SavedStateHandle,
    private val session: SessionManager,
    private val repo: OrdersRepository,
    private val queue: PendingQueue,
    private val paymentsRepo: PaymentsRepository,
    network: NetworkMonitor,
) : ViewModel() {
    private val orderId: String = savedStateHandle.get<String>("orderId") ?: ""

    private val _state = MutableStateFlow(OrderDetailUiState())
    val state: StateFlow<OrderDetailUiState> = _state.asStateFlow()

    init {
        applyPermissions()
        viewModelScope.launch {
            queue.pending.collect { list ->
                _state.update { it.copy(pending = list.filter { a -> a.kind == PendingKind.ORDER_STATUS && a.targetId == orderId }) }
            }
        }
        viewModelScope.launch { queue.syncTick.collect { tick -> if (tick > 0) load(silent = true) } }
        viewModelScope.launch {
            network.isOnline.collect { online ->
                val was = _state.value.online
                _state.update { it.copy(online = online) }
                if (online && !was) {
                    val report = runCatching { queue.drain() }.getOrNull()
                    if (report != null && report.synced > 0) {
                        _state.update { it.copy(message = "Synced ${report.synced} queued change${if (report.synced == 1) "" else "s"}.") }
                    }
                    load(silent = true)
                    loadRequests()
                }
            }
        }
        load()
        loadRequests()
        viewModelScope.launch {
            while (isActive) {
                delay(8_000)
                val s = _state.value
                if (s.online && s.order != null) loadRequests()
            }
        }
    }

    private fun applyPermissions() {
        val active = session.state.value as? SessionState.Active
        val profile = active?.profile
        _state.update {
            it.copy(
                canUpdate = profile?.has(Perms.ORDERS_UPDATE) == true,
                canCancel = profile?.has(Perms.ORDERS_CANCEL) == true,
                canPay = profile?.has(Perms.PAYMENTS_CREATE) == true,
                branchName = profile?.branch(active.branchId)?.name ?: "",
            )
        }
    }

    fun load(silent: Boolean = false) {
        if (orderId.isBlank()) {
            _state.update { it.copy(loading = false, error = "Order not found.") }
            return
        }
        viewModelScope.launch {
            if (silent) _state.update { it.copy(refreshing = true) } else _state.update { it.copy(loading = true, error = null) }
            try {
                val loaded = repo.loadOrder(orderId)
                _state.update {
                    it.copy(
                        loading = false,
                        refreshing = false,
                        order = loaded.data,
                        cachedAt = (loaded as? Loaded.Cached)?.cachedAt,
                        error = null,
                    )
                }
            } catch (e: Exception) {
                val ex = e as? ApiException
                _state.update {
                    it.copy(
                        loading = false,
                        refreshing = false,
                        error = when {
                            ex?.kind?.isConnectivity == true && it.order == null -> "You're offline and this order isn't saved on this device yet."
                            ex?.kind == com.aurevia.app.core.result.ErrorKind.NOT_FOUND -> "This order no longer exists."
                            else -> ex?.message ?: "Couldn't load the order."
                        },
                    )
                }
            }
        }
    }

    fun refresh() {
        load(silent = true)
        loadRequests()
    }
    fun dismissError() = _state.update { it.copy(actionError = null, proofError = null) }
    fun consumeMessage() = _state.update { it.copy(message = null) }
    fun dismissCancelDialog() = _state.update { it.copy(showCancelDialog = false) }

    /** Live only: guest payment requests are financial context and are never cached or queued. */
    fun loadRequests() {
        if (orderId.isBlank() || !_state.value.online) return
        viewModelScope.launch {
            paymentsRepo.loadPaymentRequests(orderId).onSuccess { rows ->
                _state.update { it.copy(requests = rows) }
            }
        }
    }

    fun reportProofError(message: String) = _state.update { it.copy(proofError = message) }
    fun dismissProofError() = _state.update { it.copy(proofError = null) }

    /** Waiter uploads the photo of the guest's transaction; the server stores it and completes the request. */
    fun uploadProof(requestId: String, imageBase64: String) {
        val s = _state.value
        if (s.proofBusy) return
        if (!s.online) {
            _state.update { it.copy(proofError = "You're offline. Sending the transaction photo needs a live connection and is never queued.") }
            return
        }
        if (!s.canUpdate) {
            _state.update { it.copy(proofError = "Your role can't send transaction photos.") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(proofBusy = true, proofError = null) }
            paymentsRepo.uploadPaymentProof(requestId, orderId, imageBase64, "image/jpeg", null).fold(
                onSuccess = { updated ->
                    _state.update {
                        it.copy(
                            proofBusy = false,
                            message = if (updated.status == "COMPLETED") "Photo sent — payment request completed." else "Photo sent to the cashier.",
                        )
                    }
                    loadRequests()
                    load(silent = true)
                },
                onFailure = { err ->
                    val ex = err as? ApiException
                    _state.update {
                        it.copy(
                            proofBusy = false,
                            online = if (ex?.kind?.isConnectivity == true) false else it.online,
                            proofError = ex?.message ?: "Couldn't send the photo.",
                        )
                    }
                    loadRequests()
                },
            )
        }
    }

    fun perform(action: OrderAction) {
        val current = _state.value.order ?: return
        if (_state.value.busyStatus != null) return
        if (action.toStatus == "CANCELLED") {
            _state.update { it.copy(showCancelDialog = true, actionError = null) }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(busyStatus = action.toStatus, actionError = null, message = null) }
            if (!_state.value.online) {
                queue.enqueueOrderStatus(orderId, current.orderNumber, action.toStatus)
                _state.update {
                    it.copy(
                        busyStatus = null,
                        message = "Offline — \"${action.label}\" queued for ${current.orderNumber}. It will sync automatically when you're back online.",
                    )
                }
                return@launch
            }
            repo.updateOrderStatusLive(orderId, action.toStatus).fold(
                onSuccess = { updated ->
                    _state.update { it.copy(busyStatus = null, order = updated, cachedAt = null, message = "Order marked ${OrderFlow.orderStatusLabel(updated.status).lowercase()}.") }
                    load(silent = true)
                },
                onFailure = { err ->
                    val ex = err as? ApiException
                    if (ex?.kind?.isConnectivity == true) {
                        queue.enqueueOrderStatus(orderId, current.orderNumber, action.toStatus)
                        _state.update {
                            it.copy(
                                busyStatus = null,
                                online = false,
                                message = "Connection lost — \"${action.label}\" queued for ${current.orderNumber}. It will sync automatically.",
                            )
                        }
                    } else {
                        _state.update {
                            it.copy(
                                busyStatus = null,
                                actionError = "Couldn't ${action.label.lowercase()}: ${ex?.message ?: "the order may have changed."} The latest order state has been loaded.",
                            )
                        }
                        load(silent = true)
                    }
                },
            )
        }
    }

    fun confirmCancel(reason: String) {
        val current = _state.value.order ?: return
        if (_state.value.busyStatus != null) return
        if (!_state.value.online) {
            _state.update { it.copy(showCancelDialog = false, actionError = "Cancelling an order needs a live connection. Nothing was cancelled.") }
            return
        }
        val note = reason.trim().ifBlank { null }
        viewModelScope.launch {
            _state.update { it.copy(busyStatus = "CANCELLED", actionError = null) }
            repo.updateOrderStatusLive(orderId, "CANCELLED", note).fold(
                onSuccess = { updated ->
                    _state.update { it.copy(busyStatus = null, showCancelDialog = false, order = updated, cachedAt = null, message = "${current.orderNumber} cancelled.") }
                    load(silent = true)
                },
                onFailure = { err ->
                    val ex = err as? ApiException
                    _state.update {
                        it.copy(
                            busyStatus = null,
                            showCancelDialog = false,
                            actionError = "Couldn't cancel the order: ${ex?.message ?: "please try again."}",
                        )
                    }
                    load(silent = true)
                },
            )
        }
    }
}

@Composable
fun OrderDetailScreen(
    onBack: () -> Unit,
    onOpenBill: (String) -> Unit,
    vm: OrderDetailViewModel = hiltViewModel(),
) {
    val state by vm.state.collectAsState()
    var cancelReason by rememberSaveable { mutableStateOf("") }

    LaunchedEffect(state.message) {
        if (state.message != null) {
            delay(4500)
            vm.consumeMessage()
        }
    }

    Column(Modifier.fillMaxSize().background(BrandWarm)) {
        val order = state.order
        BrandTopBar(
            title = order?.orderNumber?.ifBlank { "Order" } ?: "Order",
            subtitle = order?.let { listOfNotNull(state.branchName.ifBlank { null }, OrderFlow.orderTypeLabel(it.type)).joinToString(" · ") } ?: "",
            onBack = onBack,
            actions = {
                IconButton(onClick = { vm.refresh() }, enabled = !state.refreshing) {
                    Icon(Icons.Outlined.Refresh, contentDescription = "Refresh order", tint = Color.White)
                }
            },
        )

        if (state.cachedAt != null) OfflineNotice(cachedAt = state.cachedAt)

        when {
            state.loading && order == null -> LoadingState("Loading order…")
            state.error != null && order == null -> ErrorState(message = state.error ?: "", onRetry = { vm.load() })
            order == null -> ErrorState(message = "Order not found.", onRetry = { vm.load() })
            else -> {
                val full = order
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    if (!state.online) {
                        item {
                            Banner(
                                text = "You're offline. Status updates you make are queued and synced automatically. Cancelling and payments need a connection.",
                                tone = Tone(Warning100, Warning600),
                            )
                        }
                    }
                    state.message?.let { msg ->
                        item { Banner(text = msg, tone = Tone(Success100, Success600)) }
                    }
                    state.actionError?.let { err ->
                        item {
                            Banner(text = err, tone = Tone(Danger100, Danger600), actionLabel = "Dismiss", onAction = vm::dismissError)
                        }
                    }
                    state.pending.takeIf { it.isNotEmpty() }?.let { pend ->
                        item {
                            Surface(color = Amber100, contentColor = Amber600, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
                                Column(Modifier.padding(12.dp)) {
                                    Text("Queued offline — not yet applied on the server", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                                    pend.forEach { p ->
                                        Text("• ${p.description}${p.lastError?.let { " (last attempt: $it)" } ?: ""}", style = MaterialTheme.typography.bodySmall)
                                    }
                                }
                            }
                        }
                    }

                    item { OrderSummaryCard(full) }

                    item {
                        OrderActionsCard(
                            order = full,
                            state = state,
                            onAction = vm::perform,
                        )
                    }

                    state.requests.firstOrNull()?.let { request ->
                        item(key = "guest-payment") {
                            GuestPaymentRequestCard(
                                request = request,
                                state = state,
                                onUploadProof = vm::uploadProof,
                                onProofError = vm::reportProofError,
                                onDismissProofError = vm::dismissProofError,
                            )
                        }
                    }

                    if (state.canPay) {
                        item {
                            SectionCard(title = "Payment") {
                                AmountRow("Total", Money.format(full.totalMinor, full.currency), bold = true)
                                AmountRow("Paid", Money.format(full.paidMinor, full.currency))
                                if (full.refundedMinor > 0) AmountRow("Refunded", "−${Money.format(full.refundedMinor, full.currency)}")
                                AmountRow(
                                    label = "Balance due",
                                    value = Money.format(full.balanceDueMinor, full.currency),
                                    bold = true,
                                    valueColor = if (full.balanceDueMinor > 0) Danger600 else Success600,
                                )
                                if (full.status != "CANCELLED" && full.balanceDueMinor > 0) {
                                    PrimaryButton(
                                        text = "Take payment",
                                        onClick = { onOpenBill(full.id) },
                                        modifier = Modifier.fillMaxWidth().padding(top = 10.dp),
                                    )
                                }
                                if (full.paidMinor > 0 || full.refundedMinor > 0) {
                                    SecondaryButton(
                                        text = "Payments, receipts & refunds",
                                        onClick = { onOpenBill(full.id) },
                                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                                    )
                                }
                            }
                        }
                    }

                    item {
                        SectionCard(title = "Items (${full.items.sumOf { it.quantity }})") {
                            if (full.items.isEmpty()) {
                                Text("No items on this order.", color = BrandMuted, style = MaterialTheme.typography.bodyMedium)
                            }
                            full.items.forEachIndexed { idx, item ->
                                if (idx > 0) {
                                    Box(Modifier.fillMaxWidth().padding(vertical = 8.dp).height(1.dp).background(OutlineLight))
                                }
                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                                    Box(
                                        modifier = Modifier.background(BrandDark, RoundedCornerShape(6.dp)).padding(horizontal = 7.dp, vertical = 2.dp),
                                    ) {
                                        Text("${item.quantity}×", color = BrandGold, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                                    }
                                    Spacer(Modifier.width(8.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(item.nameSnapshot.ifBlank { "Item" }, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText)
                                        if (!item.variantNameSnapshot.isNullOrBlank()) {
                                            Text(item.variantNameSnapshot ?: "", style = MaterialTheme.typography.bodySmall, color = BrandMuted)
                                        }
                                        if (!item.modifiersText.isNullOrBlank()) {
                                            Text(item.modifiersText ?: "", style = MaterialTheme.typography.bodySmall, color = BrandMuted)
                                        }
                                        if (!item.specialInstructions.isNullOrBlank()) {
                                            Text("Note: ${item.specialInstructions}", style = MaterialTheme.typography.bodySmall, color = Amber600, fontWeight = FontWeight.Medium)
                                        }
                                        Text(
                                            "${Money.format(item.effectiveUnitMinor, full.currency)} each",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = BrandMuted,
                                            modifier = Modifier.padding(top = 2.dp),
                                        )
                                    }
                                    Column(horizontalAlignment = Alignment.End) {
                                        Text(Money.format(item.lineSubtotalMinor, full.currency), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText)
                                        if (item.status != "PENDING") {
                                            StatusPill(OrderFlow.orderStatusLabel(item.status), ticketStatusTone(item.status), modifier = Modifier.padding(top = 4.dp))
                                        }
                                    }
                                }
                            }
                        }
                    }

                    item {
                        SectionCard(title = "Bill summary") {
                            AmountRow("Subtotal", Money.format(full.subtotalMinor, full.currency))
                            if (full.discountMinor > 0) {
                                AmountRow("Discount${full.discountReason?.let { " · $it" } ?: ""}", "−${Money.format(full.discountMinor, full.currency)}", valueColor = Success600)
                            }
                            if (full.serviceChargeMinor > 0) AmountRow("Service charge", Money.format(full.serviceChargeMinor, full.currency))
                            AmountRow("Tax", Money.format(full.taxMinor, full.currency))
                            Box(Modifier.fillMaxWidth().padding(vertical = 6.dp).height(1.dp).background(OutlineLight))
                            AmountRow("Total", Money.format(full.totalMinor, full.currency), bold = true)
                            if (full.paidMinor > 0) AmountRow("Paid", Money.format(full.paidMinor, full.currency), valueColor = Success600)
                            if (full.balanceDueMinor > 0 && full.status != "CANCELLED") {
                                AmountRow("Due", Money.format(full.balanceDueMinor, full.currency), bold = true, valueColor = Danger600)
                            }
                            Text(
                                "Amounts are calculated by the server from the live menu and are authoritative.",
                                style = MaterialTheme.typography.labelSmall,
                                color = BrandMuted,
                                modifier = Modifier.padding(top = 8.dp),
                            )
                        }
                    }

                    if (full.kitchenTickets.isNotEmpty()) {
                        item {
                            SectionCard(title = "Kitchen tickets") {
                                full.kitchenTickets.forEach { t ->
                                    Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                                        Column(Modifier.weight(1f)) {
                                            Text(
                                                listOfNotNull(t.ticketNumber.ifBlank { "Ticket" }, t.station?.name?.takeIf { it.isNotBlank() }).joinToString(" · "),
                                                style = MaterialTheme.typography.bodyMedium,
                                                fontWeight = FontWeight.SemiBold,
                                                color = BrandText,
                                            )
                                            Text(
                                                "${t.items.joinToString(", ") { "${it.quantity}× ${it.nameSnapshot}" }}",
                                                style = MaterialTheme.typography.bodySmall,
                                                color = BrandMuted,
                                                maxLines = 2,
                                            )
                                        }
                                        Spacer(Modifier.width(8.dp))
                                        StatusPill(OrderFlow.ticketStatusLabel(t.status), ticketStatusTone(t.status))
                                    }
                                }
                            }
                        }
                    }

                    if (full.statusHistory.isNotEmpty()) {
                        item {
                            SectionCard(title = "History") {
                                full.statusHistory.forEachIndexed { idx, h ->
                                    Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), verticalAlignment = Alignment.Top) {
                                        Column(Modifier.weight(1f)) {
                                            Text(
                                                OrderFlow.orderStatusLabel(h.toStatus) + (h.fromStatus?.let { " (from ${OrderFlow.orderStatusLabel(it)})" } ?: ""),
                                                style = MaterialTheme.typography.bodyMedium,
                                                fontWeight = FontWeight.Medium,
                                                color = BrandText,
                                            )
                                            if (!h.note.isNullOrBlank()) {
                                                Text(h.note ?: "", style = MaterialTheme.typography.bodySmall, color = BrandMuted)
                                            }
                                        }
                                        Text(TimeFmt.dateTime(h.createdAt), style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                                    }
                                    if (idx < full.statusHistory.size - 1) {
                                        Box(Modifier.fillMaxWidth().height(1.dp).background(OutlineLight))
                                    }
                                }
                            }
                        }
                    }

                    item {
                        Text(
                            "Order placed ${TimeFmt.ago(full.placedAt ?: full.createdAt)} · last updated ${TimeFmt.ago(full.updatedAt)}",
                            style = MaterialTheme.typography.labelSmall,
                            color = BrandMuted,
                            modifier = Modifier.padding(horizontal = 4.dp, vertical = 4.dp),
                        )
                    }
                }
            }
        }
    }

    if (state.showCancelDialog && state.order != null) {
        AlertDialog(
            onDismissRequest = { if (state.busyStatus == null) vm.dismissCancelDialog() },
            containerColor = SurfaceLight,
            title = { Text("Cancel ${state.order?.orderNumber ?: "order"}?", style = MaterialTheme.typography.titleLarge, color = BrandText) },
            text = {
                Column {
                    Text(
                        "This cancels the order for the kitchen and the guest. It needs a live connection and can't be undone.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = BrandMuted,
                    )
                    Spacer(Modifier.height(10.dp))
                    AppTextField(
                        value = cancelReason,
                        onValueChange = { if (it.length <= 240) cancelReason = it },
                        label = "Reason (optional)",
                        placeholder = "e.g. Guest left, wrong table",
                        enabled = state.busyStatus == null,
                    )
                }
            },
            confirmButton = {
                PrimaryButton(
                    text = "Cancel order",
                    onClick = {
                        vm.confirmCancel(cancelReason)
                        cancelReason = ""
                    },
                    loading = state.busyStatus == "CANCELLED",
                    enabled = state.busyStatus == null && state.online,
                    containerColor = Danger600,
                )
            },
            dismissButton = {
                SecondaryButton(
                    text = "Keep order",
                    onClick = {
                        cancelReason = ""
                        vm.dismissCancelDialog()
                    },
                    enabled = state.busyStatus == null,
                )
            },
        )
    }
}

@Composable
private fun OrderSummaryCard(order: OrderDto) {
    SectionCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            StatusPill(OrderFlow.orderStatusLabel(order.status), orderStatusTone(order.status))
            Spacer(Modifier.width(8.dp))
            Text(
                OrderFlow.orderTypeLabel(order.type),
                style = MaterialTheme.typography.labelLarge,
                color = BrandText,
                fontWeight = FontWeight.SemiBold,
            )
            if (order.source.isNotBlank()) {
                Text(
                    " · ${OrderFlow.orderSourceLabel(order.source)}",
                    style = MaterialTheme.typography.labelLarge,
                    color = BrandMuted,
                )
            }
            Spacer(Modifier.weight(1f))
            Text(Money.format(order.totalMinor, order.currency), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = BrandText)
        }
        Spacer(Modifier.height(10.dp))
        InfoLine("Table", order.table?.name?.takeIf { it.isNotBlank() } ?: "—")
        InfoLine("Guests", order.guestCount?.takeIf { it > 0 }?.toString() ?: "—")
        InfoLine("Waiter", order.waiter?.fullName?.takeIf { it.isNotBlank() } ?: "—")
        if (!order.guestName.isNullOrBlank()) InfoLine("Guest", order.guestName ?: "")
        InfoLine("Placed", "${TimeFmt.dateTime(order.createdAt)} (${TimeFmt.ago(order.createdAt)})")
        if (!order.notes.isNullOrBlank()) {
            Spacer(Modifier.height(6.dp))
            Surface(color = Amber100, shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth()) {
                Text(
                    "Note: ${order.notes}",
                    style = MaterialTheme.typography.bodySmall,
                    color = Amber600,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                )
            }
        }
        if (order.status == "CANCELLED" && !order.cancelReason.isNullOrBlank()) {
            Spacer(Modifier.height(6.dp))
            Surface(color = Danger100, shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth()) {
                Text(
                    "Cancelled: ${order.cancelReason}",
                    style = MaterialTheme.typography.bodySmall,
                    color = Danger600,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                )
            }
        }
    }
}

@Composable
private fun InfoLine(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Text(label, modifier = Modifier.width(84.dp), style = MaterialTheme.typography.bodySmall, color = BrandMuted)
        Text(value, style = MaterialTheme.typography.bodySmall, color = BrandText, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun OrderActionsCard(order: OrderDto, state: OrderDetailUiState, onAction: (OrderAction) -> Unit) {
    val fullyPaid = order.paidMinor >= order.totalMinor && order.totalMinor > 0 || order.balanceDueMinor <= 0 && order.paidMinor > 0
    val actions = if (state.canUpdate) OrderFlow.orderActions(order.status, fullyPaid, state.canCancel) else emptyList()
    val busy = state.busyStatus != null

    SectionCard(title = "Actions") {
        if (actions.isEmpty()) {
            val hint = when {
                !state.canUpdate -> "Your role can view this order but not change its status."
                order.status == "COMPLETED" -> "This order is complete. Nothing left to do."
                order.status == "CANCELLED" -> "This order was cancelled."
                order.status == "SERVED" && !fullyPaid -> "Mark the order complete after it has been paid in the POS."
                order.status == "CONFIRMED" || order.status == "PREPARING" -> "The kitchen is working on this order. Its status updates automatically as tickets progress."
                else -> "No actions are available for this order right now."
            }
            Text(hint, style = MaterialTheme.typography.bodyMedium, color = BrandMuted)
        } else {
            actions.forEach { action ->
                val isCancel = action.toStatus == "CANCELLED"
                val onlineBlocked = action.requiresOnline && !state.online
                if (isCancel) {
                    SecondaryButton(
                        text = if (onlineBlocked) "Cancel order (needs connection)" else action.label,
                        onClick = { onAction(action) },
                        enabled = !busy && !onlineBlocked,
                        contentColor = if (onlineBlocked) BrandMuted else Danger600,
                        borderColor = Danger600.copy(alpha = 0.4f),
                        modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                    )
                } else {
                    PrimaryButton(
                        text = action.label,
                        onClick = { onAction(action) },
                        enabled = !busy,
                        loading = state.busyStatus == action.toStatus,
                        modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                    )
                }
            }
            if (!state.online) {
                Text(
                    "Offline: \"Confirm order\", \"Mark served\" and \"Complete order\" are queued and synced automatically. The server stays authoritative and may reject a queued change if the order has moved on.",
                    style = MaterialTheme.typography.labelSmall,
                    color = BrandMuted,
                    modifier = Modifier.padding(top = 8.dp),
                )
            }
        }
    }
}

/**
 * Shows the latest guest payment request on the order. When the cashier marks the guest's money
 * received, the waiter photographs the guest's transaction (camera app via FileProvider) and the
 * photo is sent to the cashier as proof. Live only — the photo is never queued offline.
 */
@Composable
private fun GuestPaymentRequestCard(
    request: PaymentRequestDto,
    state: OrderDetailUiState,
    onUploadProof: (String, String) -> Unit,
    onProofError: (String) -> Unit,
    onDismissProofError: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var pendingFile by remember { mutableStateOf<File?>(null) }
    val takePicture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val file = pendingFile
        pendingFile = null
        if (ok && file != null && file.exists()) {
            scope.launch {
                val base64 = withContext(Dispatchers.IO) { encodeProofPhoto(file) }
                file.delete()
                if (base64 == null) onProofError("Couldn't read the photo — take it again.") else onUploadProof(request.id, base64)
            }
        } else {
            file?.delete()
        }
    }
    val currency = request.currency.ifBlank { state.order?.currency ?: "ETB" }
    val canTakePhoto = request.status == "RECEIVED" || request.status == "PROOF_SUBMITTED"

    SectionCard(title = "Guest payment") {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(Money.format(request.amountMinor, currency), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = BrandText)
                Text(
                    "Requested ${TimeFmt.dateTime(request.sentAt ?: request.createdAt)}",
                    style = MaterialTheme.typography.labelSmall,
                    color = BrandMuted,
                )
            }
            StatusPill(paymentRequestStatusLabel(request.status), paymentRequestStatusTone(request.status))
        }
        Spacer(Modifier.height(8.dp))
        when (request.status) {
            "SENT" -> Text(
                "The cashier sent the bill to the guest's phone. Waiting for the guest to pay — nothing to photograph yet.",
                style = MaterialTheme.typography.bodyMedium,
                color = BrandMuted,
            )
            "RECEIVED" -> {
                val ref = request.payment?.reference?.takeIf { it.isNotBlank() }
                Text(
                    "Money received" + (ref?.let { " · ref $it" } ?: "") +
                        ". Photograph the guest's transaction (their phone or receipt) and send it to the cashier as proof.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = BrandText,
                )
            }
            "PROOF_SUBMITTED" -> Banner(
                "Photo sent — waiting for the cashier to confirm the money arrived.",
                Tone(Success100, Success600),
            )
            "COMPLETED" -> Banner(
                "Completed — money received and the transaction photo is on file.",
                Tone(Success100, Success600),
            )
            "CANCELLED" -> Text(
                "This payment request was cancelled" + (request.cancelReason?.takeIf { it.isNotBlank() }?.let { " — $it" } ?: "") + ".",
                style = MaterialTheme.typography.bodyMedium,
                color = BrandMuted,
            )
            else -> Text(paymentRequestStatusLabel(request.status), style = MaterialTheme.typography.bodyMedium, color = BrandMuted)
        }

        if (canTakePhoto) {
            Spacer(Modifier.height(10.dp))
            if (state.canUpdate) {
                PrimaryButton(
                    text = if (request.status == "RECEIVED") "Photograph transaction" else "Retake photo",
                    onClick = {
                        val dir = File(context.cacheDir, "exports").apply { mkdirs() }
                        val file = File(dir, "proof-${request.id.take(8)}-${System.currentTimeMillis()}.jpg")
                        pendingFile = file
                        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
                        runCatching { takePicture.launch(uri) }.onFailure {
                            pendingFile = null
                            file.delete()
                            onProofError("No camera app is available on this device.")
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = state.online && !state.proofBusy,
                    loading = state.proofBusy,
                    icon = Icons.Outlined.PhotoCamera,
                )
                Text(
                    if (!state.online) "You're offline. Sending the photo needs a live connection and is never queued."
                    else "The photo is stored on the server, visible only to staff, and completes the payment request once the money is marked received.",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (!state.online) Warning600 else BrandMuted,
                    modifier = Modifier.padding(top = 6.dp),
                )
            } else {
                Text(
                    "A waiter or cashier photographs the guest's transaction to finish this request.",
                    style = MaterialTheme.typography.labelSmall,
                    color = BrandMuted,
                )
            }
        }

        state.proofError?.let { err ->
            Spacer(Modifier.height(8.dp))
            Banner(
                text = err,
                tone = Tone(Danger100, Danger600),
                actionLabel = "Dismiss",
                onAction = onDismissProofError,
            )
        }
    }
}

/** Camera photos are large; downscale to max 1280 px and compress to JPEG so the upload stays fast. */
private fun encodeProofPhoto(file: File): String? = runCatching {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 1280) sample *= 2
    val decoded = BitmapFactory.decodeFile(file.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
    val longest = maxOf(decoded.width, decoded.height)
    val scale = if (longest > 1280) 1280f / longest else 1f
    val scaled = if (scale < 1f) {
        Bitmap.createScaledBitmap(decoded, (decoded.width * scale).roundToInt().coerceAtLeast(1), (decoded.height * scale).roundToInt().coerceAtLeast(1), true)
    } else {
        decoded
    }
    val out = ByteArrayOutputStream()
    scaled.compress(Bitmap.CompressFormat.JPEG, 72, out)
    if (scaled !== decoded) scaled.recycle()
    decoded.recycle()
    val bytes = out.toByteArray()
    if (bytes.size < 64) null else Base64.encodeToString(bytes, Base64.NO_WRAP)
}.getOrNull()

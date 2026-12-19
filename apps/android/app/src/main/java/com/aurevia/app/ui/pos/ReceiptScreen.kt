package com.aurevia.app.ui.pos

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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.aurevia.app.core.result.ApiException
import com.aurevia.app.data.cache.Loaded
import com.aurevia.app.data.remote.ReceiptDto
import com.aurevia.app.data.repository.ReceiptsRepository
import com.aurevia.app.ui.components.AmountRow
import com.aurevia.app.ui.components.BrandTopBar
import com.aurevia.app.ui.components.ErrorState
import com.aurevia.app.ui.components.LoadingState
import com.aurevia.app.ui.components.OfflineNotice
import com.aurevia.app.ui.theme.BrandMuted
import com.aurevia.app.ui.theme.BrandText
import com.aurevia.app.ui.theme.BrandWarm
import com.aurevia.app.ui.theme.OutlineLight
import com.aurevia.app.util.TimeFmt
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class ReceiptUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val error: String? = null,
    val cachedAt: Long? = null,
    val receipt: ReceiptDto? = null,
)

@HiltViewModel
class ReceiptViewModel @Inject constructor(
    savedStateHandle: SavedStateHandle,
    private val receiptsRepo: ReceiptsRepository,
) : ViewModel() {
    private val receiptId: String = savedStateHandle.get<String>("receiptId") ?: ""
    private val _state = MutableStateFlow(ReceiptUiState())
    val state: StateFlow<ReceiptUiState> = _state.asStateFlow()

    init {
        load(showLoading = true)
    }

    fun refresh() {
        if (_state.value.refreshing) return
        load(showLoading = false)
    }

    private fun load(showLoading: Boolean) {
        if (receiptId.isBlank()) {
            _state.update { it.copy(loading = false, error = "This receipt link is missing its reference.") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(loading = showLoading, refreshing = !showLoading, error = null) }
            try {
                val loaded = receiptsRepo.loadReceipt(receiptId)
                _state.update {
                    it.copy(
                        loading = false,
                        refreshing = false,
                        error = null,
                        receipt = loaded.data,
                        cachedAt = (loaded as? Loaded.Cached)?.cachedAt,
                    )
                }
            } catch (e: Exception) {
                val ex = e as? ApiException
                _state.update {
                    it.copy(
                        loading = false,
                        refreshing = false,
                        error = if (it.receipt == null) {
                            if (ex?.kind?.isConnectivity == true) {
                                "You're offline and this receipt isn't saved on this device yet. Connect once to load it."
                            } else {
                                ex?.message ?: "Couldn't load the receipt."
                            }
                        } else {
                            null
                        },
                    )
                }
            }
        }
    }
}

@Composable
fun ReceiptScreen(onBack: () -> Unit, vm: ReceiptViewModel = hiltViewModel()) {
    val state by vm.state.collectAsState()
    val receipt = state.receipt

    Column(Modifier.fillMaxSize().background(BrandWarm)) {
        BrandTopBar(
            title = receipt?.receiptNumber?.takeIf { it.isNotBlank() }?.let { "Receipt $it" } ?: "Receipt",
            subtitle = receipt?.let { listOfNotNull(receiptTypeLabel(it.type), it.snapshot.business?.branch ?: it.branch?.name).joinToString(" · ") },
            onBack = onBack,
            actions = {
                IconButton(onClick = { vm.refresh() }, enabled = !state.refreshing && !state.loading) {
                    Icon(Icons.Outlined.Refresh, contentDescription = "Refresh receipt", tint = Color.White)
                }
            },
        )
        if (state.cachedAt != null) OfflineNotice(cachedAt = state.cachedAt)
        when {
            state.loading && receipt == null -> LoadingState("Loading receipt…")
            state.error != null && receipt == null -> ErrorState(message = state.error ?: "", onRetry = { vm.refresh() })
            receipt == null -> LoadingState("Loading receipt…")
            else -> ReceiptBody(receipt)
        }
    }
}

@Composable
private fun ReceiptBody(receipt: ReceiptDto) {
    val snap = receipt.snapshot
    val currency = receipt.currency.ifBlank { snap.order?.currency ?: "ETB" }
    val totals = snap.totals
    val subtotal = totals?.subtotalMinor ?: receipt.subtotalMinor
    val discount = totals?.discountMinor ?: receipt.discountMinor
    val service = totals?.serviceChargeMinor ?: receipt.serviceMinor
    val tax = totals?.taxMinor ?: receipt.taxMinor
    val total = totals?.totalMinor ?: receipt.totalMinor
    val paid = totals?.paidMinor
    val due = totals?.dueMinor

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item(key = "paper") {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                color = Color.White,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, OutlineLight),
            ) {
                Column(Modifier.fillMaxWidth().padding(18.dp)) {
                    val business = snap.business
                    Text(
                        business?.name?.ifBlank { null } ?: "AUREVIA",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = BrandText,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    val placeLine = listOfNotNull(business?.branch, business?.address).filter { it.isNotBlank() }.joinToString(" · ")
                    if (placeLine.isNotBlank()) {
                        Text(placeLine, style = MaterialTheme.typography.bodySmall, color = BrandMuted, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                    }
                    if (!business?.phone.isNullOrBlank()) {
                        Text("Tel ${business?.phone}", style = MaterialTheme.typography.bodySmall, color = BrandMuted, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                    }

                    ReceiptDivider()

                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(receipt.receiptNumber.ifBlank { "Receipt" }, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = BrandText)
                            Text(receiptTypeLabel(receipt.type), style = MaterialTheme.typography.bodySmall, color = BrandMuted)
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text("Issued", style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                            Text(TimeFmt.full(receipt.issuedAt ?: snap.issuedAt), style = MaterialTheme.typography.bodySmall, color = BrandText, fontWeight = FontWeight.Medium)
                        }
                    }

                    val order = snap.order
                    if (order != null) {
                        ReceiptDivider()
                        ReceiptLine("Order", order.orderNumber.ifBlank { "—" })
                        order.type?.takeIf { it.isNotBlank() }?.let { ReceiptLine("Type", receiptOrderType(it)) }
                        order.table?.takeIf { it.isNotBlank() }?.let { ReceiptLine("Table", it) }
                        order.guestName?.takeIf { it.isNotBlank() }?.let { ReceiptLine("Guest", it) }
                    }

                    if (snap.items.isNotEmpty()) {
                        ReceiptDivider()
                        Row(Modifier.fillMaxWidth().padding(bottom = 4.dp)) {
                            Text("QTY  ITEM", style = MaterialTheme.typography.labelSmall, color = BrandMuted, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                            Text("AMOUNT", style = MaterialTheme.typography.labelSmall, color = BrandMuted, fontWeight = FontWeight.Bold)
                        }
                        snap.items.forEach { item ->
                            Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.Top) {
                                Text("${item.quantity}×", style = MaterialTheme.typography.bodyMedium, color = BrandMuted, modifier = Modifier.width(30.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(
                                        item.name + (item.variant?.let { " · $it" } ?: ""),
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = FontWeight.Medium,
                                        color = BrandText,
                                    )
                                    if (!item.modifiersText.isNullOrBlank()) {
                                        Text(item.modifiersText ?: "", style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                                    }
                                    if (item.unitPriceMinor != null) {
                                        Text("${Money(item.unitPriceMinor, currency)} each", style = MaterialTheme.typography.labelSmall, color = BrandMuted, modifier = Modifier.padding(top = 1.dp))
                                    }
                                }
                                Text(Money(item.lineTotalMinor, currency), style = MaterialTheme.typography.bodyMedium, color = BrandText)
                            }
                        }
                    }

                    ReceiptDivider()
                    AmountRow("Subtotal", Money(subtotal, currency))
                    if (discount > 0) AmountRow("Discount", "-${Money(discount, currency)}")
                    if (service > 0) AmountRow("Service charge", Money(service, currency))
                    AmountRow("Tax", Money(tax, currency))
                    Box(Modifier.fillMaxWidth().padding(vertical = 5.dp).height(1.dp).background(OutlineLight))
                    AmountRow("Total", Money(total, currency), bold = true)
                    if (paid != null) AmountRow("Paid", Money(paid, currency))
                    if (due != null) AmountRow("Balance due", Money(due, currency), bold = due > 0)

                    val payment = snap.payment
                    if (payment != null) {
                        ReceiptDivider()
                        Text("PAYMENT", style = MaterialTheme.typography.labelSmall, color = BrandMuted, fontWeight = FontWeight.Bold, modifier = Modifier.padding(bottom = 4.dp))
                        ReceiptLine("Method", payment.methodLabel.ifBlank { posMethodLabel(payment.methodKind) })
                        ReceiptLine("Amount", Money(payment.amountMinor, currency))
                        if (payment.amountTenderedMinor != null) ReceiptLine("Cash received", Money(payment.amountTenderedMinor, currency))
                        if (payment.changeMinor != null) ReceiptLine("Change", Money(payment.changeMinor, currency))
                        if (payment.reference.isNotBlank()) ReceiptLine("Reference", payment.reference)
                        if (payment.providerReference != null) ReceiptLine("Provider ref", payment.providerReference ?: "")
                        if (payment.providerTransactionId != null) ReceiptLine("Transaction", payment.providerTransactionId ?: "")
                        if (payment.verifiedAt != null || payment.verifiedSource != null) {
                            ReceiptLine(
                                "Verified",
                                listOfNotNull(
                                    payment.verifiedAt?.let { TimeFmt.full(it) },
                                    payment.verifiedSource?.replace('_', ' '),
                                ).joinToString(" · "),
                            )
                        }
                    }

                    val refund = snap.refund
                    if (refund != null) {
                        ReceiptDivider()
                        Text("REFUND", style = MaterialTheme.typography.labelSmall, color = BrandMuted, fontWeight = FontWeight.Bold, modifier = Modifier.padding(bottom = 4.dp))
                        ReceiptLine("Amount", Money(refund.amountMinor, currency))
                        if (!refund.reason.isNullOrBlank()) ReceiptLine("Reason", refund.reason ?: "")
                        if (!refund.reference.isNullOrBlank()) ReceiptLine("Reference", refund.reference ?: "")
                        if (!refund.processedAt.isNullOrBlank()) ReceiptLine("Processed", TimeFmt.full(refund.processedAt))
                        if (!refund.processedBy.isNullOrBlank()) ReceiptLine("By", refund.processedBy ?: "")
                    }

                    val issuedBy = receipt.issuedBy?.fullName
                    if (!issuedBy.isNullOrBlank()) {
                        ReceiptDivider()
                        ReceiptLine("Served by", issuedBy ?: "")
                    }

                    ReceiptDivider()
                    Text(
                        "This receipt is an immutable snapshot issued at payment time. It is stored on the server and can't be edited.",
                        style = MaterialTheme.typography.labelSmall,
                        color = BrandMuted,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
        item(key = "foot") {
            Text(
                "AUREVIA · Hospitality, beautifully connected.",
                style = MaterialTheme.typography.labelSmall,
                color = BrandMuted,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
            )
        }
    }
}

@Composable
private fun ReceiptDivider() {
    Box(Modifier.fillMaxWidth().padding(vertical = 10.dp).height(1.dp).background(OutlineLight))
}

@Composable
private fun ReceiptLine(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Text(label, style = MaterialTheme.typography.bodySmall, color = BrandMuted, modifier = Modifier.width(96.dp))
        Text(
            value,
            style = MaterialTheme.typography.bodySmall,
            color = BrandText,
            fontWeight = FontWeight.Medium,
            maxLines = 3,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
    }
}

private fun receiptOrderType(type: String): String = when (type) {
    "DINE_IN" -> "Dine in"
    "TAKEAWAY" -> "Takeaway"
    "ROOM_SERVICE" -> "Room service"
    else -> type.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() }
}

private fun Money(minor: Long, currency: String): String = com.aurevia.app.core.money.Money.format(minor, currency)

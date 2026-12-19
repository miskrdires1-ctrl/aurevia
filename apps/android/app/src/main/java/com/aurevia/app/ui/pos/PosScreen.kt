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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.PointOfSale
import androidx.compose.material.icons.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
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
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.aurevia.app.core.money.Money
import com.aurevia.app.core.network.NetworkMonitor
import com.aurevia.app.core.result.ApiException
import com.aurevia.app.data.cache.Loaded
import com.aurevia.app.data.remote.BillSummaryDto
import com.aurevia.app.data.remote.RegisterDto
import com.aurevia.app.data.remote.ShiftDto
import com.aurevia.app.data.remote.ShiftMethodCountRequest
import com.aurevia.app.data.remote.CloseShiftRequest
import com.aurevia.app.data.repository.BillFilter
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
import com.aurevia.app.ui.components.EmptyState
import com.aurevia.app.ui.components.ErrorState
import com.aurevia.app.ui.components.LoadingState
import com.aurevia.app.ui.components.OfflineNotice
import com.aurevia.app.ui.components.PillChip
import com.aurevia.app.ui.components.PrimaryButton
import com.aurevia.app.ui.components.SecondaryButton
import com.aurevia.app.ui.components.SectionCard
import com.aurevia.app.ui.components.StatusPill
import com.aurevia.app.ui.components.Tone
import com.aurevia.app.ui.components.orderStatusTone
import com.aurevia.app.ui.theme.Amber600
import com.aurevia.app.ui.theme.BrandDark
import com.aurevia.app.ui.theme.BrandMuted
import com.aurevia.app.ui.theme.BrandText
import com.aurevia.app.ui.theme.BrandWarm
import com.aurevia.app.ui.theme.BrandWarm2
import com.aurevia.app.ui.theme.Danger100
import com.aurevia.app.ui.theme.Danger600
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
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

fun posMethodLabel(kind: String, label: String? = null): String {
    if (!label.isNullOrBlank()) return label
    return when (kind.uppercase()) {
        "CASH" -> "Cash"
        "BANK_TRANSFER" -> "Bank transfer"
        "TELEBIRR" -> "Telebirr"
        "CBE_BIRR" -> "CBE Birr"
        "CARD" -> "Card"
        else -> kind.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() }
    }
}

fun varianceLabel(varianceMinor: Long, currency: String): String = when {
    varianceMinor == 0L -> "Balanced"
    varianceMinor > 0L -> "Over by ${Money.format(varianceMinor, currency)}"
    else -> "Short by ${Money.format(-varianceMinor, currency)}"
}

fun varianceColor(varianceMinor: Long): Color = when {
    varianceMinor == 0L -> Success600
    varianceMinor > 0L -> Amber600
    else -> Danger600
}

data class PosUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val error: String? = null,
    val online: Boolean = true,
    val branchId: String = "",
    val branchName: String = "",
    val currency: String = "ETB",
    val canCreateOrder: Boolean = false,
    val registers: List<RegisterDto> = emptyList(),
    val registersCachedAt: Long? = null,
    val shift: ShiftDto? = null,
    val shiftCachedAt: Long? = null,
    val bills: List<BillSummaryDto> = emptyList(),
    val billsTotal: Int = 0,
    val billsCachedAt: Long? = null,
    val billsLoading: Boolean = false,
    val billsError: String? = null,
    val filter: BillFilter = BillFilter.OPEN,
    val search: String = "",
    val busy: Boolean = false,
    val actionError: String? = null,
    val message: String? = null,
    val closeDialog: Boolean = false,
    val closedShift: ShiftDto? = null,
)

@HiltViewModel
class PosViewModel @Inject constructor(
    private val session: SessionManager,
    private val posRepo: PosRepository,
    network: NetworkMonitor,
) : ViewModel() {
    private val _state = MutableStateFlow(PosUiState())
    val state: StateFlow<PosUiState> = _state.asStateFlow()

    private var searchJob: Job? = null

    init {
        val active = session.state.value as? SessionState.Active
        if (active != null) {
            _state.update {
                it.copy(
                    branchId = active.branchId,
                    branchName = active.profile.branch(active.branchId)?.name.orEmpty(),
                    currency = active.profile.currency,
                    canCreateOrder = active.profile.has(Perms.ORDERS_CREATE),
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
        viewModelScope.launch {
            if (_state.value.branchId.isBlank()) {
                _state.update { it.copy(loading = false, error = "Your account isn't linked to a branch yet.") }
                return@launch
            }
            _state.update { it.copy(loading = true) }
            reloadShiftData()
            loadBillsInternal(showSpinner = true)
        }
    }

    private suspend fun reloadShiftData() {
        val branchId = _state.value.branchId
        if (branchId.isBlank()) return
        val registerResult = runCatching { posRepo.loadRegisters(branchId) }
        val shiftResult = runCatching { posRepo.loadCurrentShift(branchId) }
        val reg = registerResult.getOrNull()
        val shift = shiftResult.getOrNull()
        val err = (registerResult.exceptionOrNull() ?: shiftResult.exceptionOrNull()) as? ApiException
        _state.update { st ->
            st.copy(
                loading = false,
                refreshing = false,
                online = if (err?.kind?.isConnectivity == true) false else st.online,
                registers = reg?.data ?: st.registers,
                registersCachedAt = (reg as? Loaded.Cached)?.cachedAt ?: st.registersCachedAt,
                shift = if (shiftResult.isSuccess) shift?.data else st.shift,
                shiftCachedAt = (shift as? Loaded.Cached)?.cachedAt ?: st.shiftCachedAt,
                error = if (registerResult.isFailure && shiftResult.isFailure) {
                    if (err?.kind?.isConnectivity == true) {
                        "You're offline and this device hasn't saved POS data yet. Connect once to load registers and the current shift."
                    } else {
                        err?.message ?: "Couldn't load the point of sale."
                    }
                } else {
                    null
                },
            )
        }
    }

    private suspend fun loadBillsInternal(showSpinner: Boolean) {
        val s = _state.value
        if (s.branchId.isBlank()) return
        if (showSpinner) _state.update { it.copy(billsLoading = true) }
        try {
            val bills = posRepo.loadBills(s.branchId, s.filter, s.search, page = 1, pageSize = 50)
            _state.update {
                it.copy(
                    billsLoading = false,
                    bills = bills.data.rows,
                    billsTotal = bills.data.total,
                    billsCachedAt = (bills as? Loaded.Cached)?.cachedAt,
                    billsError = null,
                )
            }
        } catch (e: Exception) {
            val ex = e as? ApiException
            _state.update {
                it.copy(
                    billsLoading = false,
                    online = if (ex?.kind?.isConnectivity == true) false else it.online,
                    bills = emptyList(),
                    billsTotal = 0,
                    billsError = if (ex?.kind?.isConnectivity == true) {
                        "You're offline and this bill list isn't saved on this device yet."
                    } else {
                        ex?.message ?: "Couldn't load bills."
                    },
                )
            }
        }
    }

    fun refresh() {
        if (_state.value.refreshing || _state.value.loading) return
        viewModelScope.launch {
            _state.update { it.copy(refreshing = true, error = null) }
            reloadShiftData()
            loadBillsInternal(showSpinner = !_state.value.online)
        }
    }

    fun setFilter(filter: BillFilter) {
        if (_state.value.filter == filter) return
        _state.update { it.copy(filter = filter, billsError = null) }
        viewModelScope.launch { loadBillsInternal(showSpinner = true) }
    }

    fun setSearch(q: String) {
        if (q.length > 60) return
        _state.update { it.copy(search = q) }
        searchJob?.cancel()
        searchJob = viewModelScope.launch {
            delay(300)
            loadBillsInternal(showSpinner = true)
        }
    }

    fun retryBills() {
        viewModelScope.launch { loadBillsInternal(showSpinner = true) }
    }

    fun openCloseDialog() = _state.update { it.copy(closeDialog = true, actionError = null) }
    fun dismissCloseDialog() = _state.update { it.copy(closeDialog = false, actionError = null, message = null) }
    fun dismissClosedShift() = _state.update { it.copy(closedShift = null) }
    fun dismissActionError() = _state.update { it.copy(actionError = null) }

    fun consumeMessage() = _state.update { it.copy(message = null) }

    fun openShift(registerId: String, floatText: String, notes: String) {
        val s = _state.value
        if (s.busy) return
        if (!s.online) {
            _state.update { it.copy(actionError = "You're offline. Opening a shift needs a live connection — nothing was changed.") }
            return
        }
        if (registerId.isBlank()) {
            _state.update { it.copy(actionError = "Choose a register to open.") }
            return
        }
        val float = Money.parseToMinor(floatText)
        if (float == null) {
            _state.update { it.copy(actionError = "Enter the opening float as an amount, e.g. 0 or 1500.00.") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(busy = true, actionError = null, message = null) }
            posRepo.openShift(s.branchId, registerId, float, notes).fold(
                onSuccess = { shift ->
                    _state.update {
                        it.copy(
                            busy = false,
                            shift = shift,
                            message = "Shift opened on ${shift.registerName.ifBlank { "register" }}.",
                            actionError = null,
                        )
                    }
                    reloadShiftData()
                    loadBillsInternal(showSpinner = false)
                },
                onFailure = { e ->
                    val ex = e as? ApiException
                    _state.update {
                        it.copy(
                            busy = false,
                            online = if (ex?.kind?.isConnectivity == true) false else it.online,
                            actionError = ex?.message ?: "Couldn't open the shift.",
                        )
                    }
                },
            )
        }
    }

    fun closeShift(shift: ShiftDto, countedCashMinor: Long, methodCounts: List<ShiftMethodCountRequest>, notes: String) {
        val s = _state.value
        if (s.busy) return
        if (!s.online) {
            _state.update { it.copy(actionError = "You're offline. Closing a shift needs a live connection — the shift is still open.") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(busy = true, actionError = null, message = null) }
            posRepo.closeShift(
                shiftId = shift.id,
                branchId = s.branchId,
                request = CloseShiftRequest(
                    countedCashMinor = countedCashMinor,
                    methodCounts = methodCounts.takeIf { it.isNotEmpty() },
                    notes = notes.trim().ifBlank { null },
                ),
            ).fold(
                onSuccess = { closed ->
                    _state.update {
                        it.copy(
                            busy = false,
                            closeDialog = false,
                            shift = null,
                            closedShift = closed,
                            message = "Shift closed and reconciled.",
                            actionError = null,
                        )
                    }
                    reloadShiftData()
                    loadBillsInternal(showSpinner = false)
                },
                onFailure = { e ->
                    val ex = e as? ApiException
                    _state.update {
                        it.copy(
                            busy = false,
                            online = if (ex?.kind?.isConnectivity == true) false else it.online,
                            actionError = ex?.message ?: "Couldn't close the shift.",
                        )
                    }
                },
            )
        }
    }
}

@Composable
fun PosScreen(
    onOpenBill: (String) -> Unit,
    onNewSale: () -> Unit,
    vm: PosViewModel = hiltViewModel(),
) {
    val state by vm.state.collectAsState()

    Column(Modifier.fillMaxSize().background(BrandWarm)) {
        BrandTopBar(
            title = "Point of sale",
            subtitle = listOfNotNull(
                state.branchName.takeIf { it.isNotBlank() },
                if (state.shift != null) "Shift open · ${state.shift?.registerName.orEmpty()}" else "No open shift",
            ).joinToString(" · "),
            actions = {
                if (state.canCreateOrder) {
                    IconButton(onClick = onNewSale, enabled = state.online) {
                        Icon(Icons.Outlined.Add, contentDescription = "New sale", tint = if (state.online) Color.White else Color.White.copy(alpha = 0.4f))
                    }
                }
                IconButton(onClick = { vm.refresh() }, enabled = !state.refreshing && !state.loading) {
                    Icon(Icons.Outlined.Refresh, contentDescription = "Refresh", tint = Color.White)
                }
            },
        )

        val cachedAt = state.billsCachedAt ?: state.shiftCachedAt ?: state.registersCachedAt
        if (cachedAt != null) OfflineNotice(cachedAt = cachedAt)
        if (!state.online) {
            Banner(
                text = "You're offline. Payments, discounts and shift changes need a live connection and are never queued.",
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
        if (state.actionError != null && (state.shift != null || state.closedShift != null) && !state.closeDialog) {
            Banner(
                text = state.actionError ?: "",
                tone = Tone(Danger100, Danger600),
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                actionLabel = "Dismiss",
                onAction = vm::dismissActionError,
            )
        }

        when {
            state.loading -> LoadingState("Loading the point of sale…")
            state.error != null && state.registers.isEmpty() && state.shift == null -> ErrorState(
                message = state.error ?: "",
                onRetry = { vm.refresh() },
            )
            else -> LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item(key = "shift") {
                    val shift = state.shift
                    if (shift == null) {
                        OpenShiftCard(state = state, onOpen = vm::openShift, onDismissError = vm::dismissActionError)
                    } else {
                        ShiftCard(state = state, shift = shift, onClose = vm::openCloseDialog)
                    }
                }
                item(key = "bills-header") {
                    BillsHeader(state = state, onFilter = vm::setFilter, onSearch = vm::setSearch, onNewSale = onNewSale)
                }
                items(state.bills, key = { it.id }) { bill ->
                    BillRow(bill = bill, onClick = { onOpenBill(bill.id) })
                }
                if (state.billsLoading) {
                    item(key = "bills-loading") {
                        Box(Modifier.fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(color = BrandDark, strokeWidth = 3.dp)
                        }
                    }
                }
                state.billsError?.let { err ->
                    item(key = "bills-error") {
                        Banner(
                            text = err,
                            tone = Tone(Danger100, Danger600),
                            actionLabel = "Retry",
                            onAction = vm::retryBills,
                        )
                    }
                }
                if (!state.billsLoading && state.billsError == null && state.bills.isEmpty()) {
                    item(key = "bills-empty") {
                        EmptyState(
                            icon = Icons.Outlined.ReceiptLong,
                            title = when (state.filter) {
                                BillFilter.OPEN -> if (state.search.isBlank()) "No open bills" else "No matching bills"
                                BillFilter.SETTLED -> if (state.search.isBlank()) "No settled bills yet" else "No matching bills"
                                BillFilter.ALL -> if (state.search.isBlank()) "No bills yet" else "No matching bills"
                            },
                            message = when {
                                state.search.isNotBlank() -> "Try a different order number, guest or table."
                                state.shift == null && state.filter == BillFilter.OPEN -> "Open a shift to start taking payments, or create a new sale."
                                state.filter == BillFilter.OPEN -> "Every bill is settled. Start a new sale from the menu."
                                else -> "Bills appear here as soon as an order is placed."
                            },
                            actionLabel = when {
                                state.search.isNotBlank() -> "Clear search"
                                state.shift == null && state.filter == BillFilter.OPEN -> "Show all bills"
                                else -> null
                            },
                            onAction = when {
                                state.search.isNotBlank() -> ({ vm.setSearch("") })
                                state.shift == null && state.filter == BillFilter.OPEN -> ({ vm.setFilter(BillFilter.ALL) })
                                else -> null
                            },
                        )
                    }
                }
                if (state.bills.size < state.billsTotal && !state.billsLoading && state.billsError == null) {
                    item(key = "bills-count") {
                        Text(
                            "Showing ${state.bills.size} of ${state.billsTotal} bills",
                            style = MaterialTheme.typography.labelMedium,
                            color = BrandMuted,
                            modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                        )
                    }
                }
            }
        }
    }

    val shift = state.shift
    if (state.closeDialog && shift != null) {
        CloseShiftDialog(
            shift = shift,
            currency = state.currency,
            online = state.online,
            busy = state.busy,
            error = state.actionError,
            onDismiss = vm::dismissCloseDialog,
            onConfirm = { cash, methods, notes -> vm.closeShift(shift, cash, methods, notes) },
        )
    }
    state.closedShift?.let { closed ->
        ClosedShiftDialog(
            shift = closed,
            currency = state.currency,
            onDismiss = vm::dismissClosedShift,
        )
    }
}

@Composable
private fun OpenShiftCard(state: PosUiState, onOpen: (String, String, String) -> Unit, onDismissError: () -> Unit) {
    val registers = remember(state.registers) { state.registers.filter { it.isActive } }
    var selectedId by rememberSaveable(registers) { mutableStateOf(registers.firstOrNull { it.openShift == null }?.id ?: registers.firstOrNull()?.id ?: "") }
    var floatText by rememberSaveable { mutableStateOf("") }
    var notes by rememberSaveable { mutableStateOf("") }

    SectionCard(title = "Start a shift") {
        Text(
            "Open a shift on your register before taking payments. Cash and non-cash totals are tracked per shift and reconciled when you close it.",
            style = MaterialTheme.typography.bodySmall,
            color = BrandMuted,
        )
        Spacer(Modifier.height(10.dp))
        if (registers.isEmpty()) {
            Banner(
                text = "No active registers in this branch. A manager can add registers in the AUREVIA web console.",
                tone = Tone(Neutral100, Neutral600),
            )
        } else {
            registers.forEach { register ->
                val openElsewhere = register.openShift != null
                val selected = register.id == selectedId
                Surface(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp).clickable(enabled = !openElsewhere && !state.busy) { selectedId = register.id },
                    color = if (selected) BrandWarm else SurfaceLight,
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, if (selected) BrandDark else OutlineLight),
                ) {
                    Row(Modifier.padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(
                            selected = selected,
                            onClick = null,
                            enabled = !openElsewhere && !state.busy,
                            colors = RadioButtonDefaults.colors(selectedColor = BrandDark),
                        )
                        Column(Modifier.weight(1f)) {
                            Text(register.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = if (openElsewhere) BrandMuted else BrandText)
                            Text(
                                if (openElsewhere) "Already has an open shift" else register.code.ifBlank { register.branchName },
                                style = MaterialTheme.typography.labelSmall,
                                color = if (openElsewhere) Warning600 else BrandMuted,
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            AppTextField(
                value = floatText,
                onValueChange = { floatText = it },
                label = "Opening float (${state.currency})",
                placeholder = "0.00",
                enabled = !state.busy,
                keyboardOptions = AmountKeyboardOptions,
            )
            Spacer(Modifier.height(6.dp))
            AppTextField(
                value = notes,
                onValueChange = { if (it.length <= 240) notes = it },
                label = "Notes (optional)",
                placeholder = "e.g. morning shift",
                enabled = !state.busy,
            )
            if (state.actionError != null) {
                Spacer(Modifier.height(8.dp))
                Banner(text = state.actionError, tone = Tone(Danger100, Danger600), actionLabel = "Dismiss", onAction = onDismissError)
            }
            Spacer(Modifier.height(12.dp))
            PrimaryButton(
                text = "Open shift",
                onClick = { onOpen(selectedId, floatText, notes) },
                modifier = Modifier.fillMaxWidth(),
                enabled = state.online && selectedId.isNotBlank() && !state.busy,
                loading = state.busy,
            )
            if (!state.online) {
                Text("Opening a shift needs a live connection.", style = MaterialTheme.typography.labelSmall, color = Warning600, modifier = Modifier.padding(top = 6.dp))
            }
        }
    }
}

@Composable
private fun ShiftCard(state: PosUiState, shift: ShiftDto, onClose: () -> Unit) {
    SectionCard(
        title = "Open shift",
        trailing = { StatusPill("Open", Tone(Success100, Success600)) },
    ) {
        Text(
            shift.registerName.ifBlank { "Register" } + (if (shift.registerCode.isNotBlank()) " · ${shift.registerCode}" else ""),
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.Bold,
            color = BrandText,
        )
        Text(
            listOfNotNull(
                shift.cashierName.takeIf { it.isNotBlank() }?.let { "Cashier: $it" },
                shift.openedAt?.let { "Opened ${TimeFmt.clock(it)}" },
            ).joinToString(" · "),
            style = MaterialTheme.typography.bodySmall,
            color = BrandMuted,
        )
        Spacer(Modifier.height(10.dp))
        AmountRow("Opening float", Money.format(shift.openingFloatMinor, state.currency))
        AmountRow("Cash payments received", Money.format(shift.cashPaymentsMinor, state.currency))
        if (shift.cashRefundsMinor > 0) AmountRow("Cash refunds", "-${Money.format(shift.cashRefundsMinor, state.currency)}", valueColor = Danger600)
        if (shift.nonCashExpectedMinor > 0) AmountRow("Non-cash expected", Money.format(shift.nonCashExpectedMinor, state.currency))
        Box(Modifier.fillMaxWidth().padding(vertical = 6.dp).height(1.dp).background(OutlineLight))
        AmountRow("Expected cash in drawer", Money.format(shift.expectedCashMinor, state.currency), bold = true)
        Text(
            "${shift.paymentsCount} payment${if (shift.paymentsCount == 1) "" else "s"} · ${shift.refundsCount} refund${if (shift.refundsCount == 1) "" else "s"} this shift",
            style = MaterialTheme.typography.labelSmall,
            color = BrandMuted,
            modifier = Modifier.padding(top = 4.dp),
        )
        val nonZeroMethods = shift.methods.filter { it.expectedMinor != 0L || it.paymentsMinor != 0L }
        if (nonZeroMethods.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            nonZeroMethods.forEach { m ->
                AmountRow("${posMethodLabel(m.methodKind, m.label)} expected", Money.format(m.expectedMinor, state.currency))
            }
        }
        Spacer(Modifier.height(12.dp))
        SecondaryButton(
            text = "Close shift",
            onClick = onClose,
            modifier = Modifier.fillMaxWidth(),
            enabled = state.online && !state.busy,
            contentColor = Danger600,
            borderColor = Danger600.copy(alpha = 0.5f),
        )
        if (!state.online) {
            Text("Closing a shift needs a live connection.", style = MaterialTheme.typography.labelSmall, color = Warning600, modifier = Modifier.padding(top = 6.dp))
        }
    }
}

@Composable
private fun BillsHeader(state: PosUiState, onFilter: (BillFilter) -> Unit, onSearch: (String) -> Unit, onNewSale: () -> Unit) {
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Bills", style = MaterialTheme.typography.titleMedium, color = BrandText, fontWeight = FontWeight.Bold)
                if (state.billsTotal > 0) {
                    Text("${state.billsTotal} bill${if (state.billsTotal == 1) "" else "s"}", style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                }
            }
            if (state.canCreateOrder) {
                PrimaryButton(text = "New sale", onClick = onNewSale, enabled = state.online, icon = Icons.Outlined.Add)
            }
        }
        Spacer(Modifier.height(8.dp))
        AppTextField(
            value = state.search,
            onValueChange = onSearch,
            label = "Search bills",
            placeholder = "Order number, guest or table",
            leadingIcon = Icons.Outlined.Search,
        )
        Spacer(Modifier.height(8.dp))
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(BillFilter.entries) { f ->
                PillChip(f.title, selected = state.filter == f, onClick = { onFilter(f) })
            }
        }
    }
}

@Composable
private fun BillRow(bill: BillSummaryDto, onClick: () -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        color = SurfaceLight,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, OutlineLight),
    ) {
        Column(Modifier.padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    bill.orderNumber.ifBlank { "Bill" },
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    color = BrandText,
                    modifier = Modifier.weight(1f),
                )
                StatusPill(OrderFlow.orderStatusLabel(bill.status), orderStatusTone(bill.status))
            }
            Spacer(Modifier.height(2.dp))
            Text(
                listOfNotNull(
                    OrderFlow.orderTypeLabel(bill.type),
                    bill.tableName?.takeIf { it.isNotBlank() }?.let { "Table $it" },
                    bill.guestName?.takeIf { it.isNotBlank() },
                    "${bill.itemCount} item${if (bill.itemCount == 1) "" else "s"}",
                    bill.createdAt?.let { TimeFmt.ago(it) },
                ).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = BrandMuted,
            )
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Total", style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                    Text(Money.format(bill.totalMinor, bill.currency), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText)
                }
                Column(Modifier.weight(1f)) {
                    Text("Paid", style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                    Text(Money.format(bill.paidMinor, bill.currency), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText)
                }
                Column(horizontalAlignment = Alignment.End) {
                    if (bill.status == "CANCELLED") {
                        StatusPill("Cancelled", Tone(Neutral100, Neutral600))
                    } else if (bill.isSettled || bill.dueMinor <= 0) {
                        StatusPill("Settled", Tone(Success100, Success600))
                    } else {
                        Text("Due", style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                        Text(Money.format(bill.dueMinor, bill.currency), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold, color = Warning600)
                    }
                }
            }
        }
    }
}

@Composable
private fun CloseShiftDialog(
    shift: ShiftDto,
    currency: String,
    online: Boolean,
    busy: Boolean,
    error: String?,
    onDismiss: () -> Unit,
    onConfirm: (Long, List<ShiftMethodCountRequest>, String) -> Unit,
) {
    var cashText by rememberSaveable(shift.id) { mutableStateOf(Money.formatPlain(shift.expectedCashMinor)) }
    val nonCash = remember(shift.id) { shift.methods.filter { it.methodKind != "CASH" && it.expectedMinor != 0L } }
    val methodInputs = remember(shift.id) { mutableStateMapOf<String, String>().apply { nonCash.forEach { put(it.methodKind, Money.formatPlain(it.expectedMinor)) } } }
    var notes by rememberSaveable(shift.id) { mutableStateOf("") }
    var localError by remember { mutableStateOf<String?>(null) }

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = SurfaceLight,
        title = { Text("Close shift", color = BrandText) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(
                    "${shift.registerName.ifBlank { "Register" }} · expected cash in drawer ${Money.format(shift.expectedCashMinor, currency)}",
                    style = MaterialTheme.typography.bodySmall,
                    color = BrandMuted,
                )
                Spacer(Modifier.height(10.dp))
                AppTextField(
                    value = cashText,
                    onValueChange = { cashText = it; localError = null },
                    label = "Counted cash ($currency)",
                    placeholder = "0.00",
                    enabled = !busy,
                    keyboardOptions = AmountKeyboardOptions,
                )
                nonCash.forEach { m ->
                    Spacer(Modifier.height(6.dp))
                    AppTextField(
                        value = methodInputs[m.methodKind].orEmpty(),
                        onValueChange = { methodInputs[m.methodKind] = it; localError = null },
                        label = "${posMethodLabel(m.methodKind, m.label)} counted ($currency)",
                        placeholder = Money.formatPlain(m.expectedMinor),
                        enabled = !busy,
                        keyboardOptions = AmountKeyboardOptions,
                    )
                    Text(
                        "Expected ${Money.format(m.expectedMinor, currency)}",
                        style = MaterialTheme.typography.labelSmall,
                        color = BrandMuted,
                    )
                }
                Spacer(Modifier.height(6.dp))
                AppTextField(
                    value = notes,
                    onValueChange = { if (it.length <= 240) notes = it },
                    label = "Notes (optional)",
                    enabled = !busy,
                )
                val shownError = localError ?: error
                if (shownError != null) {
                    Spacer(Modifier.height(8.dp))
                    Banner(text = shownError, tone = Tone(Danger100, Danger600))
                }
                if (!online) {
                    Spacer(Modifier.height(8.dp))
                    Banner(text = "You're offline. Closing a shift needs a live connection — nothing was sent.", tone = Tone(Warning100, Warning600))
                }
            }
        },
        confirmButton = {
            PrimaryButton(
                text = "Close shift",
                loading = busy,
                enabled = online && !busy,
                onClick = {
                    val cash = Money.parseToMinor(cashText)
                    if (cash == null) {
                        localError = "Enter the counted cash as an amount, e.g. ${Money.formatPlain(shift.expectedCashMinor)}."
                        return@PrimaryButton
                    }
                    val counts = mutableListOf<ShiftMethodCountRequest>()
                    for (m in nonCash) {
                        val raw = methodInputs[m.methodKind].orEmpty()
                        val minor = Money.parseToMinor(raw)
                        if (minor == null) {
                            localError = "Enter a valid counted amount for ${posMethodLabel(m.methodKind, m.label)}."
                            return@PrimaryButton
                        }
                        counts += ShiftMethodCountRequest(m.methodKind, minor)
                    }
                    localError = null
                    onConfirm(cash, counts, notes)
                },
            )
        },
        dismissButton = {
            SecondaryButton(text = "Keep open", onClick = onDismiss, enabled = !busy)
        },
    )
}

@Composable
private fun ClosedShiftDialog(shift: ShiftDto, currency: String, onDismiss: () -> Unit) {
    val variance = shift.varianceMinor ?: 0L
    val counted = shift.countedCashMinor ?: 0L
    val methods = remember(shift.id) { shift.methods.filter { it.countedMinor != null || it.expectedMinor != 0L || it.paymentsMinor != 0L } }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = SurfaceLight,
        title = { Text("Shift closed", color = BrandText) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(
                    "${shift.registerName.ifBlank { "Register" }} · ${shift.cashierName.ifBlank { "Cashier" }}",
                    style = MaterialTheme.typography.bodySmall,
                    color = BrandMuted,
                )
                shift.closedAt?.let {
                    Text("Closed ${TimeFmt.full(it)}", style = MaterialTheme.typography.bodySmall, color = BrandMuted)
                }
                Spacer(Modifier.height(10.dp))
                AmountRow("Opening float", Money.format(shift.openingFloatMinor, currency))
                AmountRow("Expected cash", Money.format(shift.expectedCashMinor, currency))
                AmountRow("Counted cash", Money.format(counted, currency))
                AmountRow("Cash variance", varianceLabel(variance, currency), bold = true, valueColor = varianceColor(variance))
                if (methods.isNotEmpty()) {
                    Spacer(Modifier.height(8.dp))
                    Text("By method", style = MaterialTheme.typography.labelLarge, color = BrandText, fontWeight = FontWeight.Bold)
                    methods.forEach { m ->
                        val v = m.varianceMinor
                        Column(Modifier.padding(top = 6.dp)) {
                            Text(posMethodLabel(m.methodKind, m.label), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText)
                            Text(
                                "Expected ${Money.format(m.expectedMinor, currency)} · Counted ${m.countedMinor?.let { Money.format(it, currency) } ?: "—"}",
                                style = MaterialTheme.typography.bodySmall,
                                color = BrandMuted,
                            )
                            if (v != null) {
                                Text(varianceLabel(v, currency), style = MaterialTheme.typography.bodySmall, color = varianceColor(v), fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                }
                if (shift.notes != null) {
                    Spacer(Modifier.height(8.dp))
                    Text("Notes: ${shift.notes}", style = MaterialTheme.typography.bodySmall, color = BrandMuted)
                }
                Spacer(Modifier.height(8.dp))
                Text(
                    "This reconciliation is recorded on the server for the finance team.",
                    style = MaterialTheme.typography.labelSmall,
                    color = BrandMuted,
                )
            }
        },
        confirmButton = {
            PrimaryButton(text = "Done", onClick = onDismiss)
        },
    )
}

package com.aurevia.app.ui.kitchen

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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.SoupKitchen
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.aurevia.app.core.result.ApiException
import com.aurevia.app.core.result.ErrorKind
import com.aurevia.app.core.network.NetworkMonitor
import com.aurevia.app.data.cache.Loaded
import com.aurevia.app.data.local.PendingActionEntity
import com.aurevia.app.data.queue.ConflictNotice
import com.aurevia.app.data.queue.PendingQueue
import com.aurevia.app.data.remote.KitchenStationDto
import com.aurevia.app.data.remote.KitchenTicketDto
import com.aurevia.app.data.repository.KitchenRepository
import com.aurevia.app.data.session.SessionManager
import com.aurevia.app.data.session.SessionState
import com.aurevia.app.domain.OrderFlow
import com.aurevia.app.domain.TicketAction
import com.aurevia.app.ui.components.Banner
import com.aurevia.app.ui.components.BrandTopBar
import com.aurevia.app.ui.components.EmptyState
import com.aurevia.app.ui.components.ErrorState
import com.aurevia.app.ui.components.LoadingState
import com.aurevia.app.ui.components.OfflineNotice
import com.aurevia.app.ui.components.PillChip
import com.aurevia.app.ui.components.PrimaryButton
import com.aurevia.app.ui.components.SecondaryButton
import com.aurevia.app.ui.components.StatusPill
import com.aurevia.app.ui.components.Tone
import com.aurevia.app.ui.components.priorityTone
import com.aurevia.app.ui.components.ticketStatusTone
import com.aurevia.app.ui.theme.Amber100
import com.aurevia.app.ui.theme.Amber600
import com.aurevia.app.ui.theme.BrandDark
import com.aurevia.app.ui.theme.BrandGold
import com.aurevia.app.ui.theme.BrandMuted
import com.aurevia.app.ui.theme.BrandText
import com.aurevia.app.ui.theme.BrandWarm
import com.aurevia.app.ui.theme.Danger100
import com.aurevia.app.ui.theme.Danger600
import com.aurevia.app.ui.theme.OutlineLight
import com.aurevia.app.ui.theme.Success100
import com.aurevia.app.ui.theme.Success600
import com.aurevia.app.ui.theme.SurfaceLight
import com.aurevia.app.ui.theme.Warning100
import com.aurevia.app.ui.theme.Warning600
import com.aurevia.app.ui.theme.Urgent100
import com.aurevia.app.ui.theme.Urgent600
import com.aurevia.app.util.TimeFmt
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class KitchenUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val tickets: List<KitchenTicketDto> = emptyList(),
    val stations: List<KitchenStationDto> = emptyList(),
    val stationFilter: String? = null,
    val cachedAt: Long? = null,
    val error: String? = null,
    val busyTicketId: String? = null,
    val pendingByTarget: Map<String, List<PendingActionEntity>> = emptyMap(),
    val conflicts: List<ConflictNotice> = emptyList(),
    val online: Boolean = true,
    val message: String? = null,
    val branchName: String = "",
    val lastUpdatedAt: Long? = null,
)

@HiltViewModel
class KitchenViewModel @Inject constructor(
    private val session: SessionManager,
    private val repo: KitchenRepository,
    private val queue: PendingQueue,
    network: NetworkMonitor,
) : ViewModel() {
    private val _state = MutableStateFlow(KitchenUiState())
    val state: StateFlow<KitchenUiState> = _state.asStateFlow()

    private val active get() = session.state.value as? SessionState.Active

    init {
        viewModelScope.launch {
            queue.pending.collect { list ->
                _state.update { it.copy(pendingByTarget = list.filter { a -> a.kind != "ORDER_STATUS" }.groupBy { a -> a.targetId }) }
            }
        }
        viewModelScope.launch { queue.conflicts.collect { c -> _state.update { it.copy(conflicts = c) } } }
        viewModelScope.launch {
            queue.syncTick.collect { tick -> if (tick > 0) load(silent = true) }
        }
        viewModelScope.launch {
            network.isOnline.collect { online ->
                val was = _state.value.online
                _state.update { it.copy(online = online) }
                if (online && !was) {
                    // Back online: push queued actions, then refresh from the server.
                    val report = runCatching { queue.drain() }.getOrNull()
                    _state.update { it.copy(message = report?.let { r -> if (r.synced > 0) "Synced ${r.synced} queued change${if (r.synced == 1) "" else "s"}." else null } ?: it.message) }
                    load(silent = true)
                }
            }
        }
        load()
    }

    fun load(silent: Boolean = false) {
        val current = active ?: return
        val branchId = current.branchId
        if (branchId.isBlank()) {
            _state.update { it.copy(loading = false, error = "Your account isn't linked to a branch yet.") }
            return
        }
        viewModelScope.launch {
            if (silent) _state.update { it.copy(refreshing = true) } else _state.update { it.copy(loading = true, error = null) }
            val stationId = _state.value.stationFilter
            val stations = runCatching { repo.loadStations(branchId).data }.getOrDefault(_state.value.stations)
            try {
                val loaded = repo.loadTickets(branchId, stationId)
                _state.update {
                    it.copy(
                        loading = false,
                        refreshing = false,
                        tickets = loaded.data,
                        stations = stations,
                        cachedAt = (loaded as? Loaded.Cached)?.cachedAt,
                        lastUpdatedAt = System.currentTimeMillis(),
                        error = null,
                        branchName = current.profile.branch(branchId)?.name ?: it.branchName,
                    )
                }
            } catch (e: Exception) {
                val ex = e as? ApiException
                _state.update {
                    it.copy(
                        loading = false,
                        refreshing = false,
                        stations = stations,
                        branchName = current.profile.branch(branchId)?.name ?: it.branchName,
                        error = when {
                            ex == null -> "Couldn't load kitchen tickets."
                            ex.kind.isConnectivity -> "You're offline and no saved tickets are available yet. Connect once to load the kitchen board."
                            else -> ex.message ?: "Couldn't load kitchen tickets."
                        },
                    )
                }
            }
        }
    }

    fun selectStation(stationId: String?) {
        if (_state.value.stationFilter == stationId) return
        _state.update { it.copy(stationFilter = stationId, tickets = emptyList(), loading = true, error = null) }
        load()
    }

    fun act(ticket: KitchenTicketDto, action: TicketAction) {
        if (_state.value.busyTicketId != null) return
        viewModelScope.launch {
            _state.update { it.copy(busyTicketId = ticket.id, error = null) }
            if (!_state.value.online) {
                queue.enqueueTicketStatus(ticket.id, ticket.ticketNumber, action.toStatus)
                _state.update { it.copy(busyTicketId = null, message = "Offline — \"${action.label}\" queued for ticket ${ticket.ticketNumber}. It will sync when you're back online.") }
                return@launch
            }
            val result = repo.updateTicketStatusLive(ticket.id, action.toStatus)
            result.fold(
                onSuccess = {
                    _state.update { it.copy(busyTicketId = null, message = "Ticket ${ticket.ticketNumber}: ${action.label.lowercase()}") }
                    load(silent = true)
                },
                onFailure = { err ->
                    val ex = err as? ApiException
                    if (ex?.kind?.isConnectivity == true) {
                        queue.enqueueTicketStatus(ticket.id, ticket.ticketNumber, action.toStatus)
                        _state.update { it.copy(busyTicketId = null, online = false, message = "Connection lost — \"${action.label}\" queued for ticket ${ticket.ticketNumber}.") }
                    } else {
                        _state.update { it.copy(busyTicketId = null, message = null, error = ex?.message ?: "Couldn't update the ticket. It may have changed — pull refresh to reload.") }
                        load(silent = true)
                    }
                },
            )
        }
    }

    fun setPriority(ticket: KitchenTicketDto, priority: String) {
        if (_state.value.busyTicketId != null || ticket.priority == priority) return
        viewModelScope.launch {
            _state.update { it.copy(busyTicketId = ticket.id, error = null) }
            if (!_state.value.online) {
                queue.enqueueTicketPriority(ticket.id, ticket.ticketNumber, priority)
                _state.update { it.copy(busyTicketId = null, message = "Offline — priority change queued for ticket ${ticket.ticketNumber}.") }
                return@launch
            }
            repo.updateTicketPriorityLive(ticket.id, priority).fold(
                onSuccess = {
                    _state.update { it.copy(busyTicketId = null, message = "Ticket ${ticket.ticketNumber} priority: ${OrderFlow.priorityLabel(priority)}") }
                    load(silent = true)
                },
                onFailure = { err ->
                    val ex = err as? ApiException
                    if (ex?.kind?.isConnectivity == true) {
                        queue.enqueueTicketPriority(ticket.id, ticket.ticketNumber, priority)
                        _state.update { it.copy(busyTicketId = null, online = false, message = "Connection lost — priority change queued for ticket ${ticket.ticketNumber}.") }
                    } else {
                        _state.update { it.copy(busyTicketId = null, error = ex?.message ?: "Couldn't change the priority.") }
                    }
                },
            )
        }
    }

    fun consumeMessage() = _state.update { it.copy(message = null, error = it.error?.takeIf { _ -> _state.value.tickets.isEmpty() }) }
    fun dismissError() = _state.update { it.copy(error = null) }
    fun dismissConflict(id: String) = queue.dismissConflict(id)
}

@Composable
fun KitchenScreen(vm: KitchenViewModel = hiltViewModel()) {
    val state by vm.state.collectAsState()

    LaunchedEffect(Unit) {
        while (true) {
            delay(10_000)
            vm.load(silent = true)
        }
    }
    LaunchedEffect(state.message) {
        if (state.message != null) {
            delay(4000)
            vm.consumeMessage()
        }
    }

    Column(Modifier.fillMaxSize().background(BrandWarm)) {
        BrandTopBar(
            title = "Kitchen board",
            subtitle = listOfNotNull(
                state.branchName.ifBlank { null },
                "${state.tickets.size} active ticket${if (state.tickets.size == 1) "" else "s"}",
            ).joinToString(" · "),
            actions = {
                IconButton(onClick = { vm.load(silent = true) }, enabled = !state.refreshing) {
                    Icon(Icons.Outlined.Refresh, contentDescription = "Refresh tickets", tint = Color.White)
                }
            },
        )

        if (state.cachedAt != null) OfflineNotice(cachedAt = state.cachedAt)

        if (state.stations.isNotEmpty()) {
            LazyRow(
                modifier = Modifier.fillMaxWidth().background(SurfaceLight),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                item {
                    PillChip(
                        text = "All stations",
                        badge = state.tickets.size.takeIf { state.stationFilter == null }?.toString(),
                        selected = state.stationFilter == null,
                        onClick = { vm.selectStation(null) },
                    )
                }
                items(state.stations.filter { it.isActive || it.id == state.stationFilter }, key = { it.id }) { station ->
                    PillChip(
                        text = station.name,
                        badge = station.count?.kitchenTickets?.takeIf { it > 0 }?.toString(),
                        selected = state.stationFilter == station.id,
                        onClick = { vm.selectStation(station.id) },
                    )
                }
            }
        }

        if (!state.online) {
            Banner(
                text = "You're offline. Ticket updates you make now are queued and synced automatically when the connection returns.",
                tone = Tone(Warning100, Warning600),
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
            )
        }

        state.message?.let { msg ->
            Banner(
                text = msg,
                tone = Tone(Success100, Success600),
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
            )
        }

        state.error?.let { err ->
            if (state.tickets.isNotEmpty()) {
                Banner(
                    text = err,
                    tone = Tone(Danger100, Danger600),
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                    actionLabel = "Dismiss",
                    onAction = vm::dismissError,
                )
            }
        }

        state.conflicts.firstOrNull()?.let { conflict ->
            Banner(
                text = "${conflict.title}: ${conflict.message}",
                tone = Tone(Amber100, Amber600),
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                actionLabel = "Dismiss",
                onAction = { vm.dismissConflict(conflict.id) },
            )
        }

        when {
            state.loading && state.tickets.isEmpty() -> LoadingState("Loading kitchen tickets…")
            state.error != null && state.tickets.isEmpty() -> ErrorState(message = state.error ?: "", onRetry = { vm.load() })
            state.tickets.isEmpty() && !state.loading -> EmptyState(
                icon = Icons.Outlined.SoupKitchen,
                title = "All caught up",
                message = if (state.stationFilter != null) "No active tickets at this station right now." else "No active kitchen tickets right now. New orders will appear here automatically.",
            )
            else -> LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                items(state.tickets, key = { it.id }) { ticket ->
                    TicketCard(
                        ticket = ticket,
                        busy = state.busyTicketId == ticket.id,
                        pending = state.pendingByTarget[ticket.id].orEmpty(),
                        onAction = { action -> vm.act(ticket, action) },
                        onPriority = { priority -> vm.setPriority(ticket, priority) },
                    )
                }
                item {
                    Text(
                        text = if (state.lastUpdatedAt != null) "Updated ${TimeFmt.clock(state.lastUpdatedAt ?: 0L)} · refreshes every 10 seconds" else "",
                        style = MaterialTheme.typography.labelSmall,
                        color = BrandMuted,
                        modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun TicketCard(
    ticket: KitchenTicketDto,
    busy: Boolean,
    pending: List<PendingActionEntity>,
    onAction: (TicketAction) -> Unit,
    onPriority: (String) -> Unit,
) {
    var menuOpen by remember { mutableStateOf(false) }
    val actions = remember(ticket.status) { OrderFlow.ticketActions(ticket.status) }
    val overdue = TimeFmt.isPast(ticket.dueAt) && ticket.status != "READY"
    val minutes = TimeFmt.minutesSince(ticket.startedAt ?: ticket.createdAt)
    val statusTone = ticketStatusTone(ticket.status)

    Surface(
        modifier = Modifier.fillMaxWidth(),
        color = SurfaceLight,
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, if (overdue) Danger600.copy(alpha = 0.45f) else OutlineLight),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = ticket.ticketNumber.ifBlank { "Ticket" },
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = BrandText,
                )
                Spacer(Modifier.width(8.dp))
                StatusPill(OrderFlow.ticketStatusLabel(ticket.status), statusTone)
                if (ticket.priority != "NORMAL") {
                    Spacer(Modifier.width(6.dp))
                    StatusPill(OrderFlow.priorityLabel(ticket.priority), priorityTone(ticket.priority))
                }
                Spacer(Modifier.weight(1f))
                Box {
                    Surface(
                        color = BrandWarm,
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.clickable(enabled = !busy) { menuOpen = true },
                    ) {
                        Row(Modifier.padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text("Priority", style = MaterialTheme.typography.labelMedium, color = BrandText, fontWeight = FontWeight.SemiBold)
                            Icon(Icons.Outlined.ExpandMore, contentDescription = "Change priority", tint = BrandMuted, modifier = Modifier.size(18.dp))
                        }
                    }
                    DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                        listOf("NORMAL", "HIGH", "URGENT").forEach { p ->
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        OrderFlow.priorityLabel(p) + if (p == ticket.priority) "  ✓" else "",
                                        fontWeight = if (p == ticket.priority) FontWeight.Bold else FontWeight.Normal,
                                    )
                                },
                                onClick = {
                                    menuOpen = false
                                    onPriority(p)
                                },
                            )
                        }
                    }
                }
            }

            Spacer(Modifier.height(6.dp))
            val tableName = ticket.order?.table?.name
            val typeLabel = OrderFlow.orderTypeLabel(ticket.order?.type ?: "DINE_IN")
            val where = when {
                !tableName.isNullOrBlank() -> "$typeLabel · Table $tableName"
                !ticket.order?.guestName.isNullOrBlank() -> "$typeLabel · ${ticket.order?.guestName}"
                else -> typeLabel
            }
            Text(
                text = listOfNotNull(
                    where,
                    ticket.order?.orderNumber,
                    ticket.order?.waiter?.fullName?.takeIf { it.isNotBlank() }?.let { "Waiter: $it" },
                ).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = BrandMuted,
            )
            Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = buildString {
                        append(minutes?.let { "$it min" } ?: TimeFmt.ago(ticket.createdAt))
                        if (ticket.order?.guestCount != null && ticket.order?.guestCount!! > 0) append(" · ${ticket.order?.guestCount} guests")
                    },
                    style = MaterialTheme.typography.labelMedium,
                    color = if (overdue) Danger600 else BrandMuted,
                    fontWeight = if (overdue) FontWeight.SemiBold else FontWeight.Normal,
                )
                if (!ticket.dueAt.isNullOrBlank()) {
                    Spacer(Modifier.width(10.dp))
                    val diff = TimeFmt.minutesUntil(ticket.dueAt)
                    Text(
                        text = when {
                            ticket.status == "READY" -> "Ready · due ${TimeFmt.clock(ticket.dueAt)}"
                            diff == null -> "Due ${TimeFmt.clock(ticket.dueAt)}"
                            diff < 0 -> "Overdue by ${-diff} min"
                            else -> "Due ${TimeFmt.clock(ticket.dueAt)} (${diff} min)"
                        },
                        style = MaterialTheme.typography.labelMedium,
                        color = if (overdue) Danger600 else BrandMuted,
                        fontWeight = if (overdue) FontWeight.SemiBold else FontWeight.Normal,
                    )
                }
            }

            if (!ticket.station?.name.isNullOrBlank()) {
                Text(
                    "Station: ${ticket.station?.name}",
                    style = MaterialTheme.typography.labelSmall,
                    color = BrandMuted,
                    modifier = Modifier.padding(top = 2.dp),
                )
            }

            Spacer(Modifier.height(10.dp))
            Surface(color = BrandWarm, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                    ticket.items.forEach { item ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.Top) {
                            Box(
                                modifier = Modifier
                                    .background(BrandDark, RoundedCornerShape(6.dp))
                                    .padding(horizontal = 7.dp, vertical = 2.dp),
                            ) {
                                Text("${item.quantity}×", color = BrandGold, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                            }
                            Spacer(Modifier.width(8.dp))
                            Column(Modifier.weight(1f)) {
                                Text(item.nameSnapshot, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText)
                                if (!item.modifiersText.isNullOrBlank()) {
                                    Text(item.modifiersText ?: "", style = MaterialTheme.typography.bodySmall, color = BrandMuted)
                                }
                                if (!item.specialInstructions.isNullOrBlank()) {
                                    Text(
                                        "Note: ${item.specialInstructions}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = Amber600,
                                        fontWeight = FontWeight.Medium,
                                    )
                                }
                            }
                            if (item.status != "PENDING") {
                                StatusPill(
                                    OrderFlow.ticketStatusLabel(item.status),
                                    ticketStatusTone(item.status),
                                    modifier = Modifier.padding(start = 6.dp),
                                )
                            }
                        }
                    }
                }
            }

            if (!ticket.notes.isNullOrBlank()) {
                Text(
                    "Order note: ${ticket.notes}",
                    style = MaterialTheme.typography.bodySmall,
                    color = Amber600,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.padding(top = 8.dp),
                )
            }

            pending.firstOrNull()?.let { action ->
                Surface(
                    color = Amber100,
                    contentColor = Amber600,
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier.padding(top = 8.dp),
                ) {
                    Text(
                        "Queued offline: ${action.description}",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                    )
                }
            }

            if (actions.isNotEmpty()) {
                Spacer(Modifier.height(12.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    actions.forEach { action ->
                        if (action.primary) {
                            PrimaryButton(
                                text = action.label,
                                onClick = { onAction(action) },
                                enabled = !busy,
                                loading = busy,
                                modifier = Modifier.weight(1f),
                            )
                        } else {
                            SecondaryButton(
                                text = action.label,
                                onClick = { onAction(action) },
                                enabled = !busy,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                }
                Text(
                    text = if (actions.any { it.toStatus == "PREPARING" }) "Starting a ticket also moves its order to Preparing." else if (actions.any { it.toStatus == "READY" }) "Marking all tickets ready moves the order to Ready." else "Completing the ticket clears it from the board.",
                    style = MaterialTheme.typography.labelSmall,
                    color = BrandMuted,
                    modifier = Modifier.padding(top = 6.dp),
                )
            } else if (ticket.status == "COMPLETED" || ticket.status == "CANCELLED") {
                Text(
                    "Closed ${TimeFmt.ago(ticket.completedAt ?: ticket.readyAt)}",
                    style = MaterialTheme.typography.labelSmall,
                    color = BrandMuted,
                    modifier = Modifier.padding(top = 8.dp),
                )
            }
        }
    }
}

package com.aurevia.app.ui.tables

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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.TableRestaurant
import androidx.compose.material.icons.outlined.TakeoutDining
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.aurevia.app.core.network.NetworkMonitor
import com.aurevia.app.core.result.ApiException
import com.aurevia.app.core.money.Money
import com.aurevia.app.data.cache.Loaded
import com.aurevia.app.data.local.PendingActionEntity
import com.aurevia.app.data.queue.PendingQueue
import com.aurevia.app.data.remote.TableDto
import com.aurevia.app.data.remote.TableOrderDto
import com.aurevia.app.data.repository.TablesRepository
import com.aurevia.app.data.session.SessionManager
import com.aurevia.app.data.session.SessionState
import com.aurevia.app.domain.OrderFlow
import com.aurevia.app.domain.Perms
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
import com.aurevia.app.ui.components.StatusPill
import com.aurevia.app.ui.components.Tone
import com.aurevia.app.ui.components.orderStatusTone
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
import com.aurevia.app.ui.theme.Info100
import com.aurevia.app.ui.theme.Info600
import com.aurevia.app.ui.theme.Neutral100
import com.aurevia.app.ui.theme.Neutral600
import com.aurevia.app.ui.theme.OutlineLight
import com.aurevia.app.ui.theme.Success100
import com.aurevia.app.ui.theme.Success600
import com.aurevia.app.ui.theme.SurfaceLight
import com.aurevia.app.ui.theme.Teal100
import com.aurevia.app.ui.theme.Teal600
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

fun tableStatusLabel(status: String): String = when (status) {
    "AVAILABLE" -> "Available"
    "OCCUPIED" -> "Occupied"
    "RESERVED" -> "Reserved"
    "CLEANING" -> "Cleaning"
    "INACTIVE" -> "Inactive"
    else -> status.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() }
}

fun tableStatusTone(status: String): Tone = when (status) {
    "AVAILABLE" -> Tone(Success100, Success600)
    "OCCUPIED" -> Tone(Amber100, Amber600)
    "RESERVED" -> Tone(Info100, Info600)
    "CLEANING" -> Tone(Teal100, Teal600)
    else -> Tone(Neutral100, Neutral600)
}

data class TablesUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val tables: List<TableDto> = emptyList(),
    val cachedAt: Long? = null,
    val error: String? = null,
    val query: String = "",
    val zone: String? = null,
    val online: Boolean = true,
    val branchName: String = "",
    val canCreateOrder: Boolean = false,
    val canUpdateTables: Boolean = false,
    val pendingByOrder: Map<String, List<PendingActionEntity>> = emptyMap(),
)

@HiltViewModel
class TablesViewModel @Inject constructor(
    private val session: SessionManager,
    private val repo: TablesRepository,
    queue: PendingQueue,
    network: NetworkMonitor,
) : ViewModel() {
    private val _state = MutableStateFlow(TablesUiState())
    val state: StateFlow<TablesUiState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            queue.pending.collect { list ->
                _state.update { it.copy(pendingByOrder = list.filter { a -> a.kind == "ORDER_STATUS" }.groupBy { a -> a.targetId }) }
            }
        }
        viewModelScope.launch {
            queue.syncTick.collect { tick -> if (tick > 0) load(silent = true) }
        }
        viewModelScope.launch { network.isOnline.collect { on -> _state.update { it.copy(online = on) } } }
        load()
    }

    fun load(silent: Boolean = false) {
        val active = session.state.value as? SessionState.Active ?: return
        val branchId = active.branchId
        if (branchId.isBlank()) {
            _state.update { it.copy(loading = false, error = "Your account isn't linked to a branch yet.") }
            return
        }
        viewModelScope.launch {
            if (silent) _state.update { it.copy(refreshing = true) } else _state.update { it.copy(loading = true, error = null) }
            try {
                val loaded = repo.loadTables(branchId)
                _state.update {
                    it.copy(
                        loading = false,
                        refreshing = false,
                        tables = loaded.data,
                        cachedAt = (loaded as? Loaded.Cached)?.cachedAt,
                        error = null,
                        branchName = active.profile.branch(branchId)?.name ?: it.branchName,
                        canCreateOrder = active.profile.has(Perms.ORDERS_CREATE),
                        canUpdateTables = active.profile.has(Perms.TABLES_UPDATE),
                    )
                }
            } catch (e: Exception) {
                val ex = e as? ApiException
                _state.update {
                    it.copy(
                        loading = false,
                        refreshing = false,
                        error = if (ex?.kind?.isConnectivity == true && it.tables.isEmpty()) {
                            "You're offline and no saved tables are available yet. Connect once to load them."
                        } else {
                            ex?.message ?: "Couldn't load tables."
                        },
                    )
                }
            }
        }
    }

    fun setQuery(q: String) = _state.update { it.copy(query = q) }
    fun setZone(zone: String?) = _state.update { it.copy(zone = zone) }
}

@Composable
fun TablesScreen(
    onOpenOrder: (String) -> Unit,
    onNewOrder: (tableId: String) -> Unit,
    onTakeaway: () -> Unit,
    vm: TablesViewModel = hiltViewModel(),
) {
    val state by vm.state.collectAsState()
    var selectedTableId by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        while (true) {
            delay(15_000)
            vm.load(silent = true)
        }
    }

    val zones = remember(state.tables) { state.tables.mapNotNull { it.zone?.takeIf(String::isNotBlank) }.distinct().sorted() }
    val visible = remember(state.tables, state.query, state.zone) {
        val q = state.query.trim().lowercase()
        state.tables.filter { t ->
            (state.zone == null || t.zone == state.zone) &&
                (q.isBlank() || t.name.lowercase().contains(q) || t.code.lowercase().contains(q))
        }
    }
    val activeCount = state.tables.count { it.status == "OCCUPIED" }
    val availableCount = state.tables.count { it.status == "AVAILABLE" }

    Column(Modifier.fillMaxSize().background(BrandWarm)) {
        BrandTopBar(
            title = "Tables",
            subtitle = listOfNotNull(state.branchName.ifBlank { null }, "$availableCount available · $activeCount occupied").joinToString(" · "),
            actions = {
                if (state.canCreateOrder) {
                    IconButton(onClick = onTakeaway) {
                        Icon(Icons.Outlined.TakeoutDining, contentDescription = "New takeaway order", tint = BrandGold)
                    }
                }
                IconButton(onClick = { vm.load(silent = true) }, enabled = !state.refreshing) {
                    Icon(Icons.Outlined.Refresh, contentDescription = "Refresh tables", tint = Color.White)
                }
            },
        )

        if (state.cachedAt != null) OfflineNotice(cachedAt = state.cachedAt)

        Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
            AppTextField(
                value = state.query,
                onValueChange = vm::setQuery,
                label = "Search tables",
                placeholder = "Table name or code",
                leadingIcon = Icons.Outlined.Search,
            )
        }

        if (zones.isNotEmpty()) {
            LazyRow(
                modifier = Modifier.fillMaxWidth(),
                contentPadding = PaddingValues(horizontal = 14.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                item { PillChip("All zones", selected = state.zone == null, onClick = { vm.setZone(null) }) }
                items(zones) { zone ->
                    PillChip(zone, selected = state.zone == zone, onClick = { vm.setZone(zone) })
                }
            }
        }

        when {
            state.loading && state.tables.isEmpty() -> LoadingState("Loading tables…")
            state.error != null && state.tables.isEmpty() -> ErrorState(message = state.error ?: "", onRetry = { vm.load() })
            visible.isEmpty() && state.tables.isEmpty() -> EmptyState(
                icon = Icons.Outlined.TableRestaurant,
                title = "No tables yet",
                message = "Tables are set up in the web console. Once added, they appear here for taking orders.",
            )
            visible.isEmpty() -> EmptyState(
                icon = Icons.Outlined.Search,
                title = "No matching tables",
                message = "Try a different name or zone.",
                actionLabel = "Clear filters",
                onAction = {
                    vm.setQuery("")
                    vm.setZone(null)
                },
            )
            else -> LazyVerticalGrid(
                columns = GridCells.Fixed(2),
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 12.dp, bottom = 20.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(visible, key = { it.id }) { table ->
                    TableCard(
                        table = table,
                        pendingByOrder = state.pendingByOrder,
                        onClick = { selectedTableId = table.id },
                    )
                }
            }
        }
    }

    val selected = selectedTableId?.let { id -> state.tables.firstOrNull { it.id == id } }
    if (selected != null) {
        TableSheet(
            table = selected,
            pendingByOrder = state.pendingByOrder,
            canCreateOrder = state.canCreateOrder,
            online = state.online,
            onDismiss = { selectedTableId = null },
            onOpenOrder = { orderId ->
                selectedTableId = null
                onOpenOrder(orderId)
            },
            onNewOrder = {
                selectedTableId = null
                onNewOrder(selected.id)
            },
        )
    }
}

@Composable
private fun TableCard(
    table: TableDto,
    pendingByOrder: Map<String, List<PendingActionEntity>>,
    onClick: () -> Unit,
) {
    val tone = tableStatusTone(table.status)
    val topOrder = table.orders.firstOrNull()
    Surface(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        color = SurfaceLight,
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, if (table.orders.isNotEmpty()) BrandGold.copy(alpha = 0.6f) else OutlineLight),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    table.name,
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = BrandText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                StatusPill(tableStatusLabel(table.status), tone)
            }
            Spacer(Modifier.height(4.dp))
            Text(
                text = listOfNotNull(
                    "${table.capacity} seats",
                    table.zone?.takeIf { it.isNotBlank() },
                    table.code.takeIf { it.isNotBlank() },
                ).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = BrandMuted,
            )

            if (topOrder != null) {
                Spacer(Modifier.height(10.dp))
                Surface(color = BrandWarm, shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                topOrder.orderNumber,
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.Bold,
                                color = BrandText,
                                modifier = Modifier.weight(1f),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            StatusPill(OrderFlow.orderStatusLabel(topOrder.status), orderStatusTone(topOrder.status))
                        }
                        Spacer(Modifier.height(4.dp))
                        Text(
                            Money.format(topOrder.totalMinor, topOrder.currency),
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = BrandText,
                        )
                        if (pendingByOrder[topOrder.id]?.isNotEmpty() == true) {
                            Spacer(Modifier.height(4.dp))
                            StatusPill("Queued offline", Tone(Amber100, Amber600))
                        }
                        if (table.orders.size > 1) {
                            Text(
                                "+${table.orders.size - 1} more order${if (table.orders.size > 2) "s" else ""}",
                                style = MaterialTheme.typography.labelSmall,
                                color = BrandMuted,
                                modifier = Modifier.padding(top = 4.dp),
                            )
                        }
                    }
                }
            } else {
                Spacer(Modifier.height(12.dp))
                Text(
                    "Tap to open",
                    style = MaterialTheme.typography.labelMedium,
                    color = BrandMuted,
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TableSheet(
    table: TableDto,
    pendingByOrder: Map<String, List<PendingActionEntity>>,
    canCreateOrder: Boolean,
    online: Boolean,
    onDismiss: () -> Unit,
    onOpenOrder: (String) -> Unit,
    onNewOrder: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState, containerColor = SurfaceLight) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp).padding(bottom = 20.dp).navigationBarsPadding()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(table.name, style = MaterialTheme.typography.headlineSmall, color = BrandText)
                    Text(
                        listOfNotNull(
                            table.branch?.name?.takeIf { it.isNotBlank() },
                            table.zone?.takeIf { it.isNotBlank() },
                            "${table.capacity} seats",
                        ).joinToString(" · "),
                        style = MaterialTheme.typography.bodySmall,
                        color = BrandMuted,
                    )
                }
                StatusPill(tableStatusLabel(table.status), tableStatusTone(table.status))
            }

            val waiters = table.waiterAssignments.filter { it.isActive }.mapNotNull { it.waiter?.fullName?.takeIf(String::isNotBlank) }
            if (waiters.isNotEmpty()) {
                Text(
                    "Assigned waiters: ${waiters.joinToString(", ")}",
                    style = MaterialTheme.typography.bodySmall,
                    color = BrandMuted,
                    modifier = Modifier.padding(top = 6.dp),
                )
            }

            Spacer(Modifier.height(16.dp))
            Text("Orders on this table", style = MaterialTheme.typography.titleMedium, color = BrandText)
            Spacer(Modifier.height(8.dp))
            if (table.orders.isEmpty()) {
                Text(
                    "No active orders right now.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = BrandMuted,
                    modifier = Modifier.padding(vertical = 8.dp),
                )
            } else {
                table.orders.forEach { order ->
                    OrderRow(order = order, queued = pendingByOrder[order.id]?.isNotEmpty() == true, onClick = { onOpenOrder(order.id) })
                    Spacer(Modifier.height(8.dp))
                }
            }

            Spacer(Modifier.height(10.dp))
            if (!online) {
                Banner(
                    text = "You're offline. Viewing saved table data — creating an order needs a connection.",
                    tone = Tone(Amber100, Amber600),
                    modifier = Modifier.padding(bottom = 10.dp),
                )
            }
            if (canCreateOrder) {
                PrimaryButton(
                    text = "New order for ${table.name}",
                    onClick = onNewOrder,
                    enabled = online,
                    modifier = Modifier.fillMaxWidth(),
                )
                if (!online) {
                    Text(
                        "Reconnect to start a new order — orders are never queued offline.",
                        style = MaterialTheme.typography.labelSmall,
                        color = BrandMuted,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                }
            } else {
                Text(
                    "Your role can view tables but can't create orders.",
                    style = MaterialTheme.typography.bodySmall,
                    color = BrandMuted,
                )
            }
            Spacer(Modifier.height(8.dp))
            SecondaryButton(text = "Close", onClick = onDismiss, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun OrderRow(order: TableOrderDto, queued: Boolean, onClick: () -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        color = BrandWarm,
        shape = RoundedCornerShape(12.dp),
    ) {
        Column(Modifier.padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    order.orderNumber,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    color = BrandText,
                    modifier = Modifier.weight(1f),
                )
                StatusPill(OrderFlow.orderStatusLabel(order.status), orderStatusTone(order.status))
            }
            Spacer(Modifier.height(4.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    Money.format(order.totalMinor, order.currency),
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = BrandText,
                    modifier = Modifier.weight(1f),
                )
                Text("View order ›", style = MaterialTheme.typography.labelMedium, color = BrandDark, fontWeight = FontWeight.SemiBold)
            }
            if (queued) {
                Spacer(Modifier.height(4.dp))
                StatusPill("Queued offline", Tone(Amber100, Amber600))
            }
            if (order.guestCount != null && order.guestCount > 0) {
                Text("${order.guestCount} guests", style = MaterialTheme.typography.labelSmall, color = BrandMuted, modifier = Modifier.padding(top = 2.dp))
            }
        }
    }
}

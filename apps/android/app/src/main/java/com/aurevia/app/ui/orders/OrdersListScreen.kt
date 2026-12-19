package com.aurevia.app.ui.orders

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
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.aurevia.app.core.money.Money
import com.aurevia.app.core.network.NetworkMonitor
import com.aurevia.app.core.result.ApiException
import com.aurevia.app.data.cache.Loaded
import com.aurevia.app.data.local.PendingActionEntity
import com.aurevia.app.data.queue.PendingQueue
import com.aurevia.app.data.remote.OrderDto
import com.aurevia.app.data.repository.OrderFilter
import com.aurevia.app.data.repository.OrdersRepository
import com.aurevia.app.data.session.SessionManager
import com.aurevia.app.data.session.SessionState
import com.aurevia.app.domain.OrderFlow
import com.aurevia.app.domain.Perms
import com.aurevia.app.ui.components.AppTextField
import com.aurevia.app.ui.components.BrandTopBar
import com.aurevia.app.ui.components.EmptyState
import com.aurevia.app.ui.components.ErrorState
import com.aurevia.app.ui.components.LoadingState
import com.aurevia.app.ui.components.OfflineNotice
import com.aurevia.app.ui.components.PillChip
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
import com.aurevia.app.ui.theme.OutlineLight
import com.aurevia.app.ui.theme.Success600
import com.aurevia.app.ui.theme.SurfaceLight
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

data class OrdersUiState(
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val loadingMore: Boolean = false,
    val filter: OrderFilter = OrderFilter.ACTIVE,
    val query: String = "",
    val orders: List<OrderDto> = emptyList(),
    val total: Int = 0,
    val page: Int = 1,
    val cachedAt: Long? = null,
    val error: String? = null,
    val online: Boolean = true,
    val branchName: String = "",
    val canCreate: Boolean = false,
    val pendingByOrder: Map<String, List<PendingActionEntity>> = emptyMap(),
) {
    val hasMore: Boolean get() = orders.size < total
}

@HiltViewModel
class OrdersViewModel @Inject constructor(
    private val session: SessionManager,
    private val repo: OrdersRepository,
    queue: PendingQueue,
    network: NetworkMonitor,
) : ViewModel() {
    private val _state = MutableStateFlow(OrdersUiState())
    val state: StateFlow<OrdersUiState> = _state.asStateFlow()
    private var searchJob: Job? = null

    private val pageSize = 30

    init {
        viewModelScope.launch {
            queue.pending.collect { list ->
                _state.update { it.copy(pendingByOrder = list.filter { a -> a.kind == "ORDER_STATUS" }.groupBy { a -> a.targetId }) }
            }
        }
        viewModelScope.launch {
            queue.syncTick.collect { tick -> if (tick > 0) load(reset = true, silent = true) }
        }
        viewModelScope.launch { network.isOnline.collect { on -> _state.update { it.copy(online = on) } } }
        load()
    }

    private fun loadInternal(reset: Boolean, silent: Boolean) {
        val active = session.state.value as? SessionState.Active ?: return
        val branchId = active.branchId
        if (branchId.isBlank()) {
            _state.update { it.copy(loading = false, error = "Your account isn't linked to a branch yet.") }
            return
        }
        if (!reset && (_state.value.loadingMore || !_state.value.hasMore)) return
        val nextPage = if (reset) 1 else _state.value.page + 1
        viewModelScope.launch {
            _state.update {
                when {
                    reset && !silent -> it.copy(loading = true, error = null, filter = it.filter, branchName = active.profile.branch(branchId)?.name ?: it.branchName, canCreate = active.profile.has(Perms.ORDERS_CREATE))
                    reset -> it.copy(refreshing = true)
                    else -> it.copy(loadingMore = true)
                }
            }
            try {
                val loaded = repo.loadOrders(branchId, _state.value.filter, _state.value.query, nextPage, pageSize)
                _state.update { s ->
                    val merged = if (reset) loaded.data.rows else (s.orders + loaded.data.rows).distinctBy { it.id }
                    s.copy(
                        loading = false,
                        refreshing = false,
                        loadingMore = false,
                        orders = merged,
                        total = loaded.data.total,
                        page = nextPage,
                        cachedAt = (loaded as? Loaded.Cached)?.cachedAt,
                        error = null,
                        branchName = active.profile.branch(branchId)?.name ?: s.branchName,
                        canCreate = active.profile.has(Perms.ORDERS_CREATE),
                    )
                }
            } catch (e: Exception) {
                val ex = e as? ApiException
                _state.update { s ->
                    s.copy(
                        loading = false,
                        refreshing = false,
                        loadingMore = false,
                        error = when {
                            ex?.kind?.isConnectivity == true && s.orders.isEmpty() ->
                                "You're offline and no saved orders are available for this filter yet."
                            else -> ex?.message ?: "Couldn't load orders."
                        },
                        branchName = active.profile.branch(branchId)?.name ?: s.branchName,
                        canCreate = active.profile.has(Perms.ORDERS_CREATE),
                    )
                }
            }
        }
    }

    fun load(reset: Boolean = true, silent: Boolean = false) = loadInternal(reset, silent)
    fun refresh() = loadInternal(reset = true, silent = true)
    fun loadMore() = loadInternal(reset = false, silent = false)

    fun setFilter(filter: OrderFilter) {
        if (_state.value.filter == filter) return
        _state.update { it.copy(filter = filter, orders = emptyList(), total = 0, cachedAt = null) }
        load(reset = true)
    }

    fun setQuery(q: String) {
        _state.update { it.copy(query = q) }
        searchJob?.cancel()
        searchJob = viewModelScope.launch {
            delay(300)
            load(reset = true, silent = false)
        }
    }
}

@Composable
fun OrdersScreen(
    onOpenOrder: (String) -> Unit,
    onNewOrder: () -> Unit,
    vm: OrdersViewModel = hiltViewModel(),
) {
    val state by vm.state.collectAsState()
    val listState = rememberLazyListState()

    LaunchedEffect(listState, state.orders.size, state.total) {
        snapshotFlow { listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }.collect { last ->
            if (state.orders.isNotEmpty() && last >= state.orders.size - 3 && state.hasMore && !state.loadingMore && !state.loading) {
                vm.loadMore()
            }
        }
    }

    Column(Modifier.fillMaxSize().background(BrandWarm)) {
        BrandTopBar(
            title = "Orders",
            subtitle = listOfNotNull(state.branchName.ifBlank { null }, "${state.total} order${if (state.total == 1) "" else "s"}").joinToString(" · "),
            actions = {
                if (state.canCreate) {
                    IconButton(onClick = onNewOrder) {
                        Icon(Icons.Outlined.Add, contentDescription = "New takeaway order", tint = BrandGold)
                    }
                }
                IconButton(onClick = { vm.refresh() }, enabled = !state.refreshing) {
                    Icon(Icons.Outlined.Refresh, contentDescription = "Refresh orders", tint = Color.White)
                }
            },
        )

        if (state.cachedAt != null) OfflineNotice(cachedAt = state.cachedAt)

        Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
            AppTextField(
                value = state.query,
                onValueChange = vm::setQuery,
                label = "Search orders",
                placeholder = "Order number, table or guest",
                leadingIcon = Icons.Outlined.Search,
            )
        }

        LazyRow(
            modifier = Modifier.fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(OrderFilter.entries) { filter ->
                PillChip(filter.title, selected = state.filter == filter, onClick = { vm.setFilter(filter) })
            }
        }

        when {
            state.loading && state.orders.isEmpty() -> LoadingState("Loading orders…")
            state.error != null && state.orders.isEmpty() -> ErrorState(message = state.error ?: "", onRetry = { vm.load(reset = true) })
            state.orders.isEmpty() -> EmptyState(
                icon = if (state.query.isNotBlank()) Icons.Outlined.Search else Icons.Outlined.ReceiptLong,
                title = if (state.query.isNotBlank()) "No matching orders" else "No ${state.filter.title.lowercase()} orders",
                message = when {
                    state.query.isNotBlank() -> "Check the order number or clear the search."
                    state.filter == OrderFilter.ACTIVE -> "New orders from tables, QR menus and the POS will show up here."
                    else -> "Orders with this status will show up here."
                },
                actionLabel = if (state.query.isNotBlank()) "Clear search" else null,
                onAction = if (state.query.isNotBlank()) ({ vm.setQuery("") }) else null,
            )
            else -> LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 10.dp, bottom = 20.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (state.error != null) {
                    item {
                        Text(state.error ?: "", color = com.aurevia.app.ui.theme.Danger600, style = MaterialTheme.typography.bodySmall)
                    }
                }
                items(state.orders, key = { it.id }) { order ->
                    OrderListRow(
                        order = order,
                        queued = state.pendingByOrder[order.id].orEmpty(),
                        onClick = { onOpenOrder(order.id) },
                    )
                }
                if (state.loadingMore) {
                    item {
                        Row(Modifier.fillMaxWidth().padding(10.dp), horizontalArrangement = Arrangement.Center) {
                            CircularProgressIndicator(Modifier.size(22.dp), color = BrandDark, strokeWidth = 2.dp)
                        }
                    }
                } else if (!state.hasMore && state.orders.size > 6) {
                    item {
                        Text(
                            "You've reached the end — ${state.total} order${if (state.total == 1) "" else "s"}.",
                            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                            style = MaterialTheme.typography.labelSmall,
                            color = BrandMuted,
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun OrderListRow(order: OrderDto, queued: List<PendingActionEntity>, onClick: () -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        color = SurfaceLight,
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, OutlineLight),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    order.orderNumber.ifBlank { "Order" },
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = BrandText,
                    modifier = Modifier.weight(1f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                StatusPill(OrderFlow.orderStatusLabel(order.status), orderStatusTone(order.status))
            }
            Spacer(Modifier.height(4.dp))
            Text(
                text = listOfNotNull(
                    OrderFlow.orderTypeLabel(order.type),
                    order.table?.name?.takeIf { it.isNotBlank() }?.let { "Table $it" },
                    order.guestName?.takeIf { it.isNotBlank() },
                    order.source.takeIf { it.isNotBlank() }?.let(OrderFlow::orderSourceLabel),
                ).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = BrandMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(
                        text = "${order.itemCount} item${if (order.itemCount == 1) "" else "s"} · ${TimeFmt.ago(order.createdAt)}",
                        style = MaterialTheme.typography.labelMedium,
                        color = BrandMuted,
                    )
                    if (!order.waiter?.fullName.isNullOrBlank()) {
                        Text("Waiter: ${order.waiter?.fullName}", style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                    }
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(
                        Money.format(order.totalMinor, order.currency),
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        color = BrandText,
                    )
                    val due = order.balanceDueMinor
                    if (order.status != "CANCELLED") {
                        Text(
                            text = if (due <= 0) "Paid" else "Due ${Money.format(due, order.currency)}",
                            style = MaterialTheme.typography.labelSmall,
                            color = if (due <= 0) Success600 else BrandMuted,
                            fontWeight = if (due <= 0) FontWeight.SemiBold else FontWeight.Normal,
                        )
                    } else {
                        Text("Not charged", style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                    }
                }
            }
            if (queued.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                StatusPill(
                    "Queued offline: ${queued.joinToString(" · ") { it.description }}",
                    Tone(Amber100, Amber600),
                )
            }
        }
    }
}

package com.aurevia.app.ui.order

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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.RestaurantMenu
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.aurevia.app.core.money.Money
import com.aurevia.app.core.network.NetworkMonitor
import com.aurevia.app.core.result.ApiException
import com.aurevia.app.data.cache.Loaded
import com.aurevia.app.data.remote.CreateOrderLine
import com.aurevia.app.data.remote.CreateOrderRequest
import com.aurevia.app.data.remote.MenuCategoryDto
import com.aurevia.app.data.remote.MenuItemDto
import com.aurevia.app.data.repository.MenuRepository
import com.aurevia.app.data.repository.OrdersRepository
import com.aurevia.app.data.repository.TablesRepository
import com.aurevia.app.data.session.SessionManager
import com.aurevia.app.data.session.SessionState
import com.aurevia.app.domain.CartCalculator
import com.aurevia.app.domain.CartEstimate
import com.aurevia.app.domain.CartLine
import com.aurevia.app.domain.OrderFlow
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
import com.aurevia.app.ui.components.QtyStepper
import com.aurevia.app.ui.components.SectionCard
import com.aurevia.app.ui.components.StatusPill
import com.aurevia.app.ui.components.Tone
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
import com.aurevia.app.ui.theme.Neutral100
import com.aurevia.app.ui.theme.Neutral600
import com.aurevia.app.ui.theme.OnDarkMuted
import com.aurevia.app.ui.theme.OutlineLight
import com.aurevia.app.ui.theme.Success100
import com.aurevia.app.ui.theme.Success600
import com.aurevia.app.ui.theme.SurfaceLight
import com.aurevia.app.ui.theme.Warning100
import com.aurevia.app.ui.theme.Warning600
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

data class NewOrderUiState(
    val loading: Boolean = true,
    val error: String? = null,
    val cachedAt: Long? = null,
    val online: Boolean = true,
    val tableId: String? = null,
    val tableName: String = "",
    val orderType: String = "TAKEAWAY",
    val branchName: String = "",
    val currency: String = "ETB",
    val serviceChargeBps: Int = 0,
    val fallbackTaxRateBps: Int = 0,
    val categories: List<MenuCategoryDto> = emptyList(),
    val query: String = "",
    val selectedCategoryId: String? = null,
    val cart: List<CartLine> = emptyList(),
    val guestCountText: String = "",
    val guestCountError: String? = null,
    val notes: String = "",
    val submitting: Boolean = false,
    val submitError: String? = null,
) {
    val estimate: CartEstimate get() = CartCalculator.estimate(cart, serviceChargeBps)
}

@HiltViewModel
class NewOrderViewModel @Inject constructor(
    savedStateHandle: SavedStateHandle,
    private val session: SessionManager,
    private val menuRepo: MenuRepository,
    private val tablesRepo: TablesRepository,
    private val ordersRepo: OrdersRepository,
    network: NetworkMonitor,
) : ViewModel() {
    private val tableId: String? = savedStateHandle.get<String>("tableId")?.takeIf { it.isNotBlank() }
    private val mode: String? = savedStateHandle.get<String>("mode")
    private val orderType: String = if (mode == "takeaway" || tableId == null) "TAKEAWAY" else "DINE_IN"

    private val _state = MutableStateFlow(
        NewOrderUiState(
            tableId = tableId.takeIf { orderType == "DINE_IN" },
            orderType = orderType,
        ),
    )
    val state: StateFlow<NewOrderUiState> = _state.asStateFlow()

    // Idempotency: the same composed cart retried after a network failure reuses its key, so the
    // server can never create the same order twice. Any change to the cart starts a new key.
    private var submitKey: String? = null
    private var submitFingerprint: String? = null

    init {
        viewModelScope.launch { network.isOnline.collect { on -> _state.update { it.copy(online = on) } } }
        load()
    }

    fun load() {
        val active = session.state.value as? SessionState.Active
        if (active == null) {
            _state.update { it.copy(loading = false, error = "Your session has ended. Please sign in again.") }
            return
        }
        val branchId = active.branchId
        if (branchId.isBlank()) {
            _state.update { it.copy(loading = false, error = "Your account isn't linked to a branch yet.") }
            return
        }
        viewModelScope.launch {
            _state.update {
                it.copy(
                    loading = true,
                    error = null,
                    currency = active.profile.currency,
                    serviceChargeBps = active.profile.serviceChargeBps,
                    fallbackTaxRateBps = active.profile.taxRateBps,
                    branchName = active.profile.branch(branchId)?.name ?: it.branchName,
                )
            }
            // Table name is best-effort: the menu is what matters on this screen.
            val tableName = if (orderType == "DINE_IN" && tableId != null) {
                runCatching { tablesRepo.loadTables(branchId).data.firstOrNull { it.id == tableId }?.name }.getOrNull().orEmpty()
            } else {
                ""
            }
            try {
                val menu = menuRepo.loadMenu(branchId)
                _state.update {
                    it.copy(
                        loading = false,
                        cachedAt = (menu as? Loaded.Cached)?.cachedAt,
                        categories = menu.data.flatMap { tree -> tree.categories }.filter { c -> c.isActive }.sortedBy { c -> c.sortOrder },
                        tableName = tableName.ifBlank { it.tableName },
                        error = null,
                    )
                }
            } catch (e: Exception) {
                val ex = e as? ApiException
                _state.update {
                    it.copy(
                        loading = false,
                        tableName = tableName.ifBlank { it.tableName },
                        error = if (ex?.kind?.isConnectivity == true) {
                            "You're offline and this device hasn't saved the menu yet. Connect once to load the menu, then you can browse it offline."
                        } else {
                            ex?.message ?: "Couldn't load the menu."
                        },
                    )
                }
            }
        }
    }

    fun setQuery(q: String) = _state.update { it.copy(query = q) }
    fun setCategory(categoryId: String?) = _state.update { it.copy(selectedCategoryId = categoryId) }
    fun setGuestCount(text: String) {
        if (text.length > 3 || text.any { !it.isDigit() }) return
        _state.update { it.copy(guestCountText = text, guestCountError = null, submitError = null) }
    }
    fun setNotes(text: String) {
        if (text.length > 240) return
        _state.update { it.copy(notes = text, submitError = null) }
    }

    private fun invalidateSubmitKey() {
        submitKey = null
        submitFingerprint = null
    }

    fun addToCart(item: MenuItemDto, selection: ItemSelection) {
        val variantId = if (activeVariants(item).isEmpty()) null else selection.variant?.id
        val variantName = if (activeVariants(item).isEmpty()) null else selection.variant?.name
        val unitPrice = selection.variant?.let { variantPriceMinor(item, it) } ?: item.basePriceMinor
        val key = listOf(
            item.id,
            variantId.orEmpty(),
            selection.modifierIds.sorted().joinToString(","),
            selection.instructions.orEmpty(),
        ).joinToString("|")
        val line = CartLine(
            key = key,
            menuItemId = item.id,
            name = item.name,
            variantId = variantId,
            variantName = variantName,
            unitPriceMinor = unitPrice,
            quantity = selection.quantity.coerceIn(1, 99),
            modifiers = selection.modifiers,
            specialInstructions = selection.instructions,
            taxRateBps = item.taxRateBps ?: _state.value.fallbackTaxRateBps,
        )
        _state.update { s ->
            val existing = s.cart.firstOrNull { it.key == key }
            val cart = if (existing != null) {
                s.cart.map { if (it.key == key) it.copy(quantity = (it.quantity + line.quantity).coerceAtMost(99)) else it }
            } else {
                s.cart + line
            }
            s.copy(cart = cart, submitError = null)
        }
        invalidateSubmitKey()
    }

    fun setQuantity(key: String, quantity: Int) {
        _state.update { s ->
            s.copy(cart = s.cart.map { if (it.key == key) it.copy(quantity = quantity.coerceIn(1, 99)) else it }, submitError = null)
        }
        invalidateSubmitKey()
    }

    fun removeLine(key: String) {
        _state.update { s -> s.copy(cart = s.cart.filterNot { it.key == key }, submitError = null) }
        invalidateSubmitKey()
    }

    fun clearCart() {
        _state.update { it.copy(cart = emptyList(), submitError = null, guestCountText = "", notes = "", guestCountError = null) }
        invalidateSubmitKey()
    }

    fun submit(onCreated: (String) -> Unit) {
        val s = _state.value
        if (s.submitting) return
        val active = session.state.value as? SessionState.Active ?: return
        if (!s.online) {
            _state.update { it.copy(submitError = "You're offline. New orders need a live connection so the kitchen receives them immediately — nothing was sent.") }
            return
        }
        if (s.cart.isEmpty()) {
            _state.update { it.copy(submitError = "Add at least one item before sending the order.") }
            return
        }
        val guestCount: Int? = s.guestCountText.trim().ifBlank { null }?.toIntOrNull()
        if (s.guestCountText.isNotBlank() && (guestCount == null || guestCount < 1 || guestCount > 99)) {
            _state.update { it.copy(guestCountError = "Enter a number between 1 and 99", submitError = "Check the guest count and try again.") }
            return
        }
        val fingerprint = listOf(
            active.branchId,
            s.tableId.orEmpty(),
            s.orderType,
            s.guestCountText.trim(),
            s.notes.trim(),
            s.cart.joinToString(";") { "${it.key}x${it.quantity}" },
        ).joinToString("#")
        if (submitKey == null || submitFingerprint != fingerprint) {
            submitKey = UUID.randomUUID().toString()
            submitFingerprint = fingerprint
        }
        val request = CreateOrderRequest(
            branchId = active.branchId,
            tableId = s.tableId.takeIf { s.orderType == "DINE_IN" },
            type = s.orderType,
            guestCount = guestCount,
            notes = s.notes.trim().ifBlank { null },
            idempotencyKey = submitKey ?: UUID.randomUUID().toString(),
            items = s.cart.map { line ->
                CreateOrderLine(
                    menuItemId = line.menuItemId,
                    quantity = line.quantity,
                    variantId = line.variantId,
                    modifierIds = line.modifiers.map { it.id }.takeIf { it.isNotEmpty() },
                    specialInstructions = line.specialInstructions,
                )
            },
        )
        viewModelScope.launch {
            _state.update { it.copy(submitting = true, submitError = null) }
            ordersRepo.createOrder(request).fold(
                onSuccess = { order ->
                    invalidateSubmitKey()
                    _state.update { it.copy(submitting = false, cart = emptyList(), guestCountText = "", notes = "", submitError = null) }
                    onCreated(order.id)
                },
                onFailure = { err ->
                    val ex = err as? ApiException
                    val message = when {
                        ex == null -> "Couldn't send the order. Please try again."
                        ex.kind.isConnectivity -> "Connection lost while sending — the order wasn't confirmed. Tap \"Send order\" to retry safely; it won't be created twice."
                        else -> ex.message ?: "Couldn't send the order."
                    }
                    // A rejected request (validation/conflict) is final for this exact cart: a retry needs a new key.
                    if (ex != null && !ex.kind.isConnectivity) invalidateSubmitKey()
                    _state.update { it.copy(submitting = false, submitError = message, online = if (ex?.kind?.isConnectivity == true) false else it.online) }
                },
            )
        }
    }
}

@Composable
fun NewOrderScreen(
    onBack: () -> Unit,
    onCreated: (String) -> Unit,
    vm: NewOrderViewModel = hiltViewModel(),
) {
    val state by vm.state.collectAsState()
    var configItem by remember { mutableStateOf<MenuItemDto?>(null) }
    var cartOpen by rememberSaveable { mutableStateOf(false) }

    val sections = remember(state.categories, state.query, state.selectedCategoryId) {
        val q = state.query.trim().lowercase()
        state.categories.mapNotNull { cat ->
            if (state.selectedCategoryId != null && cat.id != state.selectedCategoryId) return@mapNotNull null
            val items = cat.items.filter { it.isActive }.filter { item ->
                q.isBlank() || item.name.lowercase().contains(q) || item.description?.lowercase()?.contains(q) == true
            }
            if (items.isEmpty()) null else cat to items
        }
    }
    val categoriesWithItems = remember(state.categories) { state.categories.filter { c -> c.items.any { it.isActive } } }
    val cartCounts = remember(state.cart) { state.cart.groupBy { it.menuItemId }.mapValues { e -> e.value.sumOf { it.quantity } } }
    val estimate = state.estimate
    val hasCart = state.cart.isNotEmpty()

    Column(Modifier.fillMaxSize().background(BrandWarm)) {
        BrandTopBar(
            title = "New order",
            subtitle = listOfNotNull(
                when (state.orderType) {
                    "DINE_IN" -> listOfNotNull("Dine in", state.tableName.takeIf { it.isNotBlank() }?.let { "Table $it" }).joinToString(" · ")
                    else -> OrderFlow.orderTypeLabel(state.orderType)
                },
                state.branchName.takeIf { it.isNotBlank() },
            ).joinToString(" · "),
            onBack = onBack,
            actions = {
                IconButton(onClick = { vm.load() }, enabled = !state.loading) {
                    Icon(Icons.Outlined.Refresh, contentDescription = "Reload menu", tint = Color.White)
                }
            },
        )

        if (state.cachedAt != null) OfflineNotice(cachedAt = state.cachedAt)
        if (!state.online) {
            Banner(
                text = "You're offline. You can browse the saved menu and build the order, but sending it needs a connection — orders are never queued offline.",
                tone = Tone(Warning100, Warning600),
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
            )
        }

        when {
            state.loading && state.categories.isEmpty() -> LoadingState("Loading menu…")
            state.error != null && state.categories.isEmpty() -> ErrorState(message = state.error ?: "", onRetry = { vm.load() })
            else -> {
                Column(Modifier.padding(horizontal = 14.dp, vertical = 8.dp)) {
                    AppTextField(
                        value = state.query,
                        onValueChange = vm::setQuery,
                        label = "Search the menu",
                        placeholder = "Dish or drink name",
                        leadingIcon = Icons.Outlined.Search,
                    )
                }
                LazyRow(
                    modifier = Modifier.fillMaxWidth(),
                    contentPadding = PaddingValues(horizontal = 14.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    item { PillChip("All", selected = state.selectedCategoryId == null, onClick = { vm.setCategory(null) }) }
                    items(categoriesWithItems, key = { it.id }) { cat ->
                        PillChip(cat.name, selected = state.selectedCategoryId == cat.id, onClick = { vm.setCategory(cat.id) })
                    }
                }

                Box(Modifier.weight(1f).fillMaxWidth()) {
                    if (sections.isEmpty()) {
                        EmptyState(
                            icon = if (state.query.isNotBlank()) Icons.Outlined.Search else Icons.Outlined.RestaurantMenu,
                            title = if (state.query.isNotBlank()) "Nothing matches \"${state.query.trim()}\"" else "Nothing on the menu here",
                            message = if (state.query.isNotBlank()) "Try another dish name or clear the search." else "Menu items are managed in the web console. Pull refresh to check again.",
                            actionLabel = if (state.query.isNotBlank()) "Clear search" else "Reload menu",
                            onAction = { if (state.query.isNotBlank()) vm.setQuery("") else vm.load() },
                        )
                    } else {
                        LazyColumn(
                            modifier = Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 8.dp, bottom = if (hasCart) 96.dp else 20.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            sections.forEach { (cat, items) ->
                                item(key = "h-${cat.id}") {
                                    Text(
                                        cat.name.uppercase(),
                                        style = MaterialTheme.typography.labelMedium,
                                        color = BrandMuted,
                                        fontWeight = FontWeight.Bold,
                                        modifier = Modifier.padding(top = 6.dp, bottom = 2.dp),
                                    )
                                }
                                items(items, key = { it.id }) { item ->
                                    MenuItemRow(
                                        item = item,
                                        currency = state.currency,
                                        inCart = cartCounts[item.id] ?: 0,
                                        onClick = { configItem = item },
                                    )
                                }
                            }
                        }
                    }
                }

                if (hasCart) {
                    Surface(color = BrandDark, contentColor = Color.White, shadowElevation = 8.dp) {
                        Row(
                            modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(
                                    "${estimate.itemCount} item${if (estimate.itemCount == 1) "" else "s"} · estimated",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = OnDarkMuted,
                                )
                                Text(
                                    Money.format(estimate.totalMinor, state.currency),
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.Bold,
                                    color = Color.White,
                                )
                            }
                            PrimaryButton(
                                text = "Review order",
                                onClick = { cartOpen = true },
                                containerColor = BrandGold,
                                contentColor = BrandDark,
                            )
                        }
                    }
                }
            }
        }
    }

    configItem?.let { item ->
        ItemConfiguratorSheet(
            item = item,
            currency = state.currency,
            onDismiss = { configItem = null },
            onAdd = { selection ->
                vm.addToCart(item, selection)
                configItem = null
            },
        )
    }

    if (cartOpen) {
        CartSheet(
            state = state,
            onDismiss = { cartOpen = false },
            onSetQuantity = vm::setQuantity,
            onRemove = vm::removeLine,
            onClear = vm::clearCart,
            onGuestCount = vm::setGuestCount,
            onNotes = vm::setNotes,
            onSubmit = {
                vm.submit { orderId ->
                    cartOpen = false
                    onCreated(orderId)
                }
            },
        )
    }
}

@Composable
private fun MenuItemRow(item: MenuItemDto, currency: String, inCart: Int, onClick: () -> Unit) {
    val available = item.isAvailable && item.isActive
    Surface(
        modifier = Modifier.fillMaxWidth().clickable(enabled = available, onClick = onClick),
        color = SurfaceLight,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, if (inCart > 0) BrandGold.copy(alpha = 0.7f) else OutlineLight),
    ) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        item.name,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        color = if (available) BrandText else BrandMuted,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (inCart > 0) {
                        Spacer(Modifier.width(6.dp))
                        StatusPill("$inCart in cart", Tone(BrandDark, BrandGold))
                    }
                }
                if (!item.description.isNullOrBlank()) {
                    Text(
                        item.description ?: "",
                        style = MaterialTheme.typography.bodySmall,
                        color = BrandMuted,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(top = 2.dp),
                    )
                }
                Spacer(Modifier.height(4.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val from = activeVariants(item).isNotEmpty()
                    Text(
                        (if (from) "From " else "") + Money.format(itemFromPriceMinor(item), currency),
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = if (available) BrandText else BrandMuted,
                    )
                    if (!available) {
                        Spacer(Modifier.width(8.dp))
                        StatusPill("Unavailable", Tone(Neutral100, Neutral600))
                    }
                }
            }
            Spacer(Modifier.width(10.dp))
            Box(
                modifier = Modifier
                    .size(34.dp)
                    .background(if (available) BrandDark else BrandWarm2, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    Icons.Outlined.Add,
                    contentDescription = if (available) "Add ${item.name}" else "${item.name} is unavailable",
                    tint = if (available) BrandGold else BrandMuted,
                    modifier = Modifier.size(20.dp),
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CartSheet(
    state: NewOrderUiState,
    onDismiss: () -> Unit,
    onSetQuantity: (String, Int) -> Unit,
    onRemove: (String) -> Unit,
    onClear: () -> Unit,
    onGuestCount: (String) -> Unit,
    onNotes: (String) -> Unit,
    onSubmit: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val estimate = state.estimate
    ModalBottomSheet(onDismissRequest = { if (!state.submitting) onDismiss() }, sheetState = sheetState, containerColor = SurfaceLight) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp)
                .padding(bottom = 16.dp)
                .navigationBarsPadding()
                .imePadding(),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Review order", style = MaterialTheme.typography.headlineSmall, color = BrandText)
                    Text(
                        listOfNotNull(
                            if (state.orderType == "DINE_IN") "Dine in" else OrderFlow.orderTypeLabel(state.orderType),
                            state.tableName.takeIf { it.isNotBlank() }?.let { "Table $it" },
                        ).joinToString(" · "),
                        style = MaterialTheme.typography.bodySmall,
                        color = BrandMuted,
                    )
                }
                if (state.cart.isNotEmpty() && !state.submitting) {
                    Text(
                        "Clear all",
                        style = MaterialTheme.typography.labelLarge,
                        color = Danger600,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clickable(onClick = onClear).padding(8.dp),
                    )
                }
            }

            Spacer(Modifier.height(10.dp))
            if (state.cart.isEmpty()) {
                Text("Your order is empty — close this sheet and tap a menu item to add it.", style = MaterialTheme.typography.bodyMedium, color = BrandMuted, modifier = Modifier.padding(vertical = 12.dp))
            }
            state.cart.forEach { line ->
                Surface(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                    color = BrandWarm,
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Column(Modifier.padding(12.dp)) {
                        Row(verticalAlignment = Alignment.Top) {
                            Column(Modifier.weight(1f)) {
                                Text(
                                    line.name + (line.variantName?.let { " · $it" } ?: ""),
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = BrandText,
                                )
                                if (!line.modifiersText.isNullOrBlank()) {
                                    Text(line.modifiersText ?: "", style = MaterialTheme.typography.bodySmall, color = BrandMuted)
                                }
                                if (!line.specialInstructions.isNullOrBlank()) {
                                    Text("Note: ${line.specialInstructions}", style = MaterialTheme.typography.bodySmall, color = Amber600)
                                }
                                Text(
                                    "${Money.format(line.effectiveUnitMinor, state.currency)} each",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = BrandMuted,
                                    modifier = Modifier.padding(top = 2.dp),
                                )
                            }
                            Text(
                                Money.format(line.lineSubtotalMinor, state.currency),
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.Bold,
                                color = BrandText,
                            )
                        }
                        Spacer(Modifier.height(6.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            QtyStepper(
                                value = line.quantity,
                                onChange = { onSetQuantity(line.key, it) },
                                enabled = !state.submitting,
                            )
                            Spacer(Modifier.weight(1f))
                            IconButton(onClick = { onRemove(line.key) }, enabled = !state.submitting) {
                                Icon(Icons.Outlined.DeleteOutline, contentDescription = "Remove ${line.name}", tint = Danger600)
                            }
                        }
                    }
                }
            }

            if (state.cart.isNotEmpty()) {
                Spacer(Modifier.height(12.dp))
                SectionCard(title = "Estimated bill") {
                    AmountRow("Subtotal", Money.format(estimate.subtotalMinor, state.currency))
                    if (estimate.serviceChargeMinor > 0) {
                        AmountRow("Service charge (${Money.formatBps(state.serviceChargeBps)})", Money.format(estimate.serviceChargeMinor, state.currency))
                    }
                    AmountRow("Tax (estimated)", Money.format(estimate.taxMinor, state.currency))
                    Box(Modifier.fillMaxWidth().padding(vertical = 6.dp).height(1.dp).background(OutlineLight))
                    AmountRow("Estimated total", Money.format(estimate.totalMinor, state.currency), bold = true)
                    Text(
                        "Estimate only — the server recalculates the authoritative final bill from the live menu when you send the order.",
                        style = MaterialTheme.typography.labelSmall,
                        color = BrandMuted,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                }
            }

            if (state.orderType == "DINE_IN") {
                Spacer(Modifier.height(12.dp))
                AppTextField(
                    value = state.guestCountText,
                    onValueChange = onGuestCount,
                    label = "Guests (optional)",
                    placeholder = "e.g. 4",
                    error = state.guestCountError,
                    enabled = !state.submitting,
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = KeyboardType.Number),
                )
            }

            Spacer(Modifier.height(10.dp))
            AppTextField(
                value = state.notes,
                onValueChange = onNotes,
                label = "Order notes (optional)",
                placeholder = "Allergies, serving preferences…",
                singleLine = false,
                minLines = 2,
                enabled = !state.submitting,
            )
            Text("${state.notes.length}/240", style = MaterialTheme.typography.labelSmall, color = BrandMuted)

            if (!state.online) {
                Spacer(Modifier.height(10.dp))
                Banner(
                    text = "You're offline — sending the order needs a connection. Your cart stays here so you can send it once you're back online.",
                    tone = Tone(Warning100, Warning600),
                )
            }
            state.submitError?.let { err ->
                Spacer(Modifier.height(10.dp))
                Banner(text = err, tone = Tone(Danger100, Danger600))
            }

            Spacer(Modifier.height(14.dp))
            PrimaryButton(
                text = if (estimate.itemCount > 0) "Send order · ${Money.format(estimate.totalMinor, state.currency)}" else "Send order",
                onClick = onSubmit,
                enabled = state.cart.isNotEmpty() && state.online && !state.submitting,
                loading = state.submitting,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(6.dp))
            Text(
                "The order goes straight to the kitchen and appears on the guest's bill. Totals are confirmed by the server.",
                style = MaterialTheme.typography.labelSmall,
                color = BrandMuted,
            )
            Spacer(Modifier.height(8.dp))
            com.aurevia.app.ui.components.SecondaryButton(text = "Keep browsing", onClick = onDismiss, enabled = !state.submitting, modifier = Modifier.fillMaxWidth())
        }
    }
}

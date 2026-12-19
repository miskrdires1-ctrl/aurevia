package com.aurevia.app.data.repository

import com.aurevia.app.core.result.apiCall
import com.aurevia.app.data.cache.Loaded
import com.aurevia.app.data.cache.OfflineCache
import com.aurevia.app.data.cache.load
import com.aurevia.app.data.remote.ApiProvider
import com.aurevia.app.data.remote.CreateOrderRequest
import com.aurevia.app.data.remote.KitchenStationDto
import com.aurevia.app.data.remote.KitchenTicketDto
import com.aurevia.app.data.remote.MenuTreeDto
import com.aurevia.app.data.remote.OrderDto
import com.aurevia.app.data.remote.OrdersPageDto
import com.aurevia.app.data.remote.TableDto
import com.aurevia.app.data.remote.UpdateOrderStatusRequest
import com.aurevia.app.data.remote.UpdateTicketPriorityRequest
import com.aurevia.app.data.remote.UpdateTicketStatusRequest
import kotlinx.serialization.builtins.ListSerializer
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class MenuRepository @Inject constructor(
    private val apiProvider: ApiProvider,
    private val cache: OfflineCache,
) {
    suspend fun loadMenu(branchId: String): Loaded<List<MenuTreeDto>> =
        cache.load("menu:$branchId", ListSerializer(MenuTreeDto.serializer())) {
            apiProvider.api().menu(branchId)
        }
}

@Singleton
class TablesRepository @Inject constructor(
    private val apiProvider: ApiProvider,
    private val cache: OfflineCache,
) {
    suspend fun loadTables(branchId: String): Loaded<List<TableDto>> =
        cache.load("tables:$branchId", ListSerializer(TableDto.serializer())) {
            apiProvider.api().tables(branchId)
        }
}

enum class OrderFilter(val title: String, val activeParam: String?, val statusParam: String?) {
    ACTIVE("Active", "true", null),
    COMPLETED("Completed", null, "COMPLETED"),
    CANCELLED("Cancelled", null, "CANCELLED"),
    ALL("All", null, null),
}

@Singleton
class OrdersRepository @Inject constructor(
    private val apiProvider: ApiProvider,
    private val cache: OfflineCache,
) {
    suspend fun loadOrders(
        branchId: String,
        filter: OrderFilter,
        search: String = "",
        page: Int = 1,
        pageSize: Int = 50,
    ): Loaded<OrdersPageDto> {
        val query = search.trim()
        val key = "orders:$branchId:${filter.name}:${query.lowercase()}:$page:$pageSize"
        return cache.load(key, OrdersPageDto.serializer()) {
            apiProvider.api().orders(
                branchId = branchId,
                status = filter.statusParam,
                active = filter.activeParam,
                search = query.ifBlank { null },
                page = page,
                pageSize = pageSize,
            )
        }
    }

    suspend fun loadOrder(orderId: String): Loaded<OrderDto> =
        cache.load("order:$orderId", OrderDto.serializer()) { apiProvider.api().order(orderId) }

    /** Creates an order on the server. Never queued offline — the caller requires connectivity. */
    suspend fun createOrder(request: CreateOrderRequest): Result<OrderDto> {
        val result = apiCall { apiProvider.api().createOrder(request) }
        result.onSuccess { order ->
            runCatching {
                cache.putValue("order:${order.id}", OrderDto.serializer(), order)
                cache.removeByPrefix("orders:")
                cache.removeByPrefix("tables:")
            }
        }
        return result
    }

    /** Changes an order's status live on the server. Returns the updated order. */
    suspend fun updateOrderStatusLive(orderId: String, status: String, note: String? = null): Result<OrderDto> {
        val result = apiCall { apiProvider.api().updateOrderStatus(orderId, UpdateOrderStatusRequest(status, note)) }
        result.onSuccess { order ->
            runCatching {
                cache.putValue("order:$orderId", OrderDto.serializer(), order)
                cache.removeByPrefix("orders:")
                cache.removeByPrefix("tables:")
                cache.removeByPrefix("bills:")
                cache.remove("bill:$orderId")
            }
        }
        return result
    }
}

@Singleton
class KitchenRepository @Inject constructor(
    private val apiProvider: ApiProvider,
    private val cache: OfflineCache,
) {
    suspend fun loadStations(branchId: String): Loaded<List<KitchenStationDto>> =
        cache.load("stations:$branchId", ListSerializer(KitchenStationDto.serializer())) {
            apiProvider.api().kitchenStations(branchId)
        }

    suspend fun loadTickets(branchId: String, stationId: String? = null): Loaded<List<KitchenTicketDto>> =
        cache.load(
            "tickets:$branchId:${stationId ?: "all"}",
            ListSerializer(KitchenTicketDto.serializer()),
        ) {
            apiProvider.api().kitchenTickets(branchId = branchId, stationId = stationId)
        }

    suspend fun updateTicketStatusLive(ticketId: String, status: String): Result<KitchenTicketDto> {
        val result = apiCall { apiProvider.api().updateTicketStatus(ticketId, UpdateTicketStatusRequest(status)) }
        result.onSuccess { runCatching { cache.removeByPrefix("tickets:") } }
        return result
    }

    suspend fun updateTicketPriorityLive(ticketId: String, priority: String): Result<KitchenTicketDto> {
        val result = apiCall { apiProvider.api().updateTicketPriority(ticketId, UpdateTicketPriorityRequest(priority)) }
        result.onSuccess { runCatching { cache.removeByPrefix("tickets:") } }
        return result
    }
}

package com.aurevia.app.data.queue

import com.aurevia.app.core.result.ApiException
import com.aurevia.app.core.result.ErrorKind
import com.aurevia.app.core.result.apiCall
import com.aurevia.app.data.cache.OfflineCache
import com.aurevia.app.data.local.AppDatabase
import com.aurevia.app.data.local.PendingActionEntity
import com.aurevia.app.data.remote.ApiProvider
import com.aurevia.app.data.remote.AppJson
import com.aurevia.app.data.remote.UpdateOrderStatusRequest
import com.aurevia.app.data.remote.UpdateTicketPriorityRequest
import com.aurevia.app.data.remote.UpdateTicketStatusRequest
import com.aurevia.app.domain.OrderFlow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

object PendingKind {
    const val ORDER_STATUS = "ORDER_STATUS"
    const val TICKET_STATUS = "TICKET_STATUS"
    const val TICKET_PRIORITY = "TICKET_PRIORITY"
}

@Serializable data class OrderStatusPayload(val status: String, val note: String? = null, val orderNumber: String = "")
@Serializable data class TicketStatusPayload(val status: String, val ticketNumber: String = "")
@Serializable data class TicketPriorityPayload(val priority: String, val ticketNumber: String = "")

data class ConflictNotice(
    val id: String = UUID.randomUUID().toString(),
    val title: String,
    val description: String,
    val message: String,
)

data class DrainReport(
    val synced: Int,
    val rejected: Int,
    val conflicts: List<ConflictNotice>,
    val remaining: Int,
) {
    val nothingPending: Boolean get() = remaining == 0
}

/**
 * Offline queue for permitted, NON-FINANCIAL staff actions only: order status changes a waiter
 * makes (confirm / served / complete) and kitchen ticket status + priority changes.
 * Payments, discounts, splits, refunds and shift operations are never queued — the UI requires
 * a live connection for those and the server stays authoritative for every amount.
 *
 * Conflict rule (server wins): when the server answers 400/404/409/422 the queued action is
 * dropped and surfaced to the user as a conflict notice. Connectivity failures keep the action
 * queued for the next sync; newer server data is never overwritten with stale local data.
 */
@Singleton
class PendingQueue @Inject constructor(
    db: AppDatabase,
    private val cache: OfflineCache,
    private val apiProvider: ApiProvider,
) {
    private val dao = db.pendingDao()
    private val drainMutex = Mutex()

    private val _conflicts = MutableStateFlow<List<ConflictNotice>>(emptyList())
    val conflicts: StateFlow<List<ConflictNotice>> = _conflicts.asStateFlow()

    /** Incremented after every drain that applied at least one action, so screens can refresh. */
    private val _syncTick = MutableStateFlow(0L)
    val syncTick: StateFlow<Long> = _syncTick.asStateFlow()

    val pending: Flow<List<PendingActionEntity>> = dao.observeAll()

    suspend fun all(): List<PendingActionEntity> = dao.all()

    suspend fun pendingForTarget(kind: String, targetId: String): List<PendingActionEntity> = dao.forTarget(kind, targetId)

    /** Latest intent wins: any older queued status for the same order is replaced. */
    suspend fun enqueueOrderStatus(orderId: String, orderNumber: String, status: String, note: String? = null) {
        require(OrderFlow.isQueueableOrderStatus(status)) { "Only waiter status transitions can be queued offline" }
        dao.forTarget(PendingKind.ORDER_STATUS, orderId).forEach { dao.delete(it) }
        dao.upsert(
            PendingActionEntity(
                id = UUID.randomUUID().toString(),
                kind = PendingKind.ORDER_STATUS,
                targetId = orderId,
                title = orderNumber.ifBlank { "Order" },
                description = "Mark ${OrderFlow.orderStatusLabel(status).lowercase()}",
                payload = AppJson.json.encodeToString(OrderStatusPayload.serializer(), OrderStatusPayload(status, note, orderNumber)),
                createdAt = System.currentTimeMillis(),
                attempts = 0,
            ),
        )
    }

    suspend fun enqueueTicketStatus(ticketId: String, ticketNumber: String, status: String) {
        require(status in setOf("PREPARING", "READY", "COMPLETED")) { "Unsupported ticket status" }
        dao.forTarget(PendingKind.TICKET_STATUS, ticketId).forEach { dao.delete(it) }
        dao.upsert(
            PendingActionEntity(
                id = UUID.randomUUID().toString(),
                kind = PendingKind.TICKET_STATUS,
                targetId = ticketId,
                title = "Ticket $ticketNumber",
                description = "Mark ${OrderFlow.ticketStatusLabel(status).lowercase()}",
                payload = AppJson.json.encodeToString(TicketStatusPayload.serializer(), TicketStatusPayload(status, ticketNumber)),
                createdAt = System.currentTimeMillis(),
                attempts = 0,
            ),
        )
    }

    suspend fun enqueueTicketPriority(ticketId: String, ticketNumber: String, priority: String) {
        require(priority in setOf("NORMAL", "HIGH", "URGENT")) { "Unsupported ticket priority" }
        dao.forTarget(PendingKind.TICKET_PRIORITY, ticketId).forEach { dao.delete(it) }
        dao.upsert(
            PendingActionEntity(
                id = UUID.randomUUID().toString(),
                kind = PendingKind.TICKET_PRIORITY,
                targetId = ticketId,
                title = "Ticket $ticketNumber",
                description = "Set priority ${OrderFlow.priorityLabel(priority).lowercase()}",
                payload = AppJson.json.encodeToString(TicketPriorityPayload.serializer(), TicketPriorityPayload(priority, ticketNumber)),
                createdAt = System.currentTimeMillis(),
                attempts = 0,
            ),
        )
    }

    suspend fun clear() {
        dao.clear()
        _conflicts.value = emptyList()
    }

    fun dismissConflict(id: String) {
        _conflicts.update { list -> list.filterNot { it.id == id } }
    }

    fun clearConflicts() {
        _conflicts.value = emptyList()
    }

    /**
     * Applies queued actions in FIFO order. Stops at the first connectivity/server failure so
     * ordering is preserved for the next attempt; drops actions the server definitively rejects.
     * Serialized so concurrent callers (screens, WorkManager) can never apply an action twice.
     */
    suspend fun drain(): DrainReport = drainMutex.withLock { drainLocked() }

    private suspend fun drainLocked(): DrainReport {
        val actions = dao.all()
        if (actions.isEmpty()) return DrainReport(0, 0, emptyList(), 0)
        val api = apiProvider.api()
        var synced = 0
        var remaining = 0
        var blocked = false
        val newConflicts = mutableListOf<ConflictNotice>()

        for (action in actions) {
            if (blocked) {
                remaining++
                continue
            }
            val result: Result<*> = when (action.kind) {
                PendingKind.ORDER_STATUS -> {
                    val payload = AppJson.json.decodeFromString(OrderStatusPayload.serializer(), action.payload)
                    apiCall { api.updateOrderStatus(action.targetId, UpdateOrderStatusRequest(payload.status, payload.note)) }
                }
                PendingKind.TICKET_STATUS -> {
                    val payload = AppJson.json.decodeFromString(TicketStatusPayload.serializer(), action.payload)
                    apiCall { api.updateTicketStatus(action.targetId, UpdateTicketStatusRequest(payload.status)) }
                }
                PendingKind.TICKET_PRIORITY -> {
                    val payload = AppJson.json.decodeFromString(TicketPriorityPayload.serializer(), action.payload)
                    apiCall { api.updateTicketPriority(action.targetId, UpdateTicketPriorityRequest(payload.priority)) }
                }
                else -> {
                    dao.delete(action)
                    continue
                }
            }
            result.fold(
                onSuccess = {
                    dao.delete(action)
                    synced++
                    invalidateCaches(action)
                },
                onFailure = { error ->
                    val ex = error as? ApiException
                    when {
                        ex == null -> {
                            dao.markAttempt(action.id, action.attempts + 1, "Unknown sync error")
                            blocked = true
                            remaining++
                        }
                        ex.kind.isConnectivity || ex.kind == ErrorKind.UNAUTHORIZED || ex.kind == ErrorKind.SERVER -> {
                            dao.markAttempt(action.id, action.attempts + 1, ex.message)
                            blocked = true
                            remaining++
                        }
                        else -> {
                            // 400 / 403 / 404 / 409 / 422 — the server has newer or conflicting state. Drop it, tell the user.
                            dao.delete(action)
                            newConflicts += ConflictNotice(
                                title = action.title,
                                description = action.description,
                                message = "Not applied — ${ex.message ?: "it conflicts with newer data on the server."}",
                            )
                        }
                    }
                },
            )
        }

        if (newConflicts.isNotEmpty()) _conflicts.update { it + newConflicts }
        if (synced > 0) _syncTick.value = System.currentTimeMillis()
        return DrainReport(synced = synced, rejected = newConflicts.size, conflicts = newConflicts, remaining = remaining)
    }

    private suspend fun invalidateCaches(action: PendingActionEntity) {
        when (action.kind) {
            PendingKind.ORDER_STATUS -> {
                cache.remove("order:${action.targetId}")
                cache.removeByPrefix("orders:")
                cache.removeByPrefix("bills:")
                cache.removeByPrefix("bill:")
            }
            PendingKind.TICKET_STATUS, PendingKind.TICKET_PRIORITY -> {
                cache.removeByPrefix("tickets:")
                cache.removeByPrefix("order:")
                cache.removeByPrefix("orders:")
            }
        }
    }
}

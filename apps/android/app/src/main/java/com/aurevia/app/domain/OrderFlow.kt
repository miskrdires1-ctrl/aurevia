package com.aurevia.app.domain

/** A status transition a staff member can trigger on an order. Mirrors the server's ORDER_TRANSITIONS. */
data class OrderAction(
    val toStatus: String,
    val label: String,
    val requiresOnline: Boolean = false,
    val destructive: Boolean = false,
)

/** A status transition on a kitchen ticket. Mirrors the server's TICKET_TRANSITIONS. */
data class TicketAction(
    val toStatus: String,
    val label: String,
    val primary: Boolean,
)

object OrderFlow {
    /** Actions available to a user with orders:update for an order in [status]. Cancellation needs orders:cancel. */
    fun orderActions(status: String, fullyPaid: Boolean, canCancel: Boolean): List<OrderAction> {
        val actions = mutableListOf<OrderAction>()
        when (status) {
            "PENDING" -> actions += OrderAction("CONFIRMED", "Confirm order")
            "READY" -> actions += OrderAction("SERVED", "Mark served")
            "SERVED" -> if (fullyPaid) actions += OrderAction("COMPLETED", "Complete order")
        }
        if (canCancel && status in setOf("PENDING", "CONFIRMED", "PREPARING", "READY")) {
            actions += OrderAction("CANCELLED", "Cancel order", requiresOnline = true, destructive = true)
        }
        return actions
    }

    fun ticketActions(status: String): List<TicketAction> = when (status) {
        "QUEUED" -> listOf(
            TicketAction("PREPARING", "Start", primary = true),
            TicketAction("READY", "Mark ready", primary = false),
        )
        "PREPARING" -> listOf(TicketAction("READY", "Mark ready", primary = true))
        "READY" -> listOf(TicketAction("COMPLETED", "Complete", primary = true))
        else -> emptyList()
    }

    /** Whether a waiter may queue this transition while offline (kitchen-driven states are never queued). */
    fun isQueueableOrderStatus(status: String): Boolean = status in setOf("CONFIRMED", "SERVED", "COMPLETED")

    fun ticketTransitions() = mapOf(
        "QUEUED" to setOf("PREPARING", "READY"),
        "PREPARING" to setOf("READY"),
        "READY" to setOf("COMPLETED"),
    )

    fun orderStatusLabel(status: String): String = when (status) {
        "PENDING" -> "Pending"
        "CONFIRMED" -> "Confirmed"
        "PREPARING" -> "Preparing"
        "READY" -> "Ready"
        "SERVED" -> "Served"
        "COMPLETED" -> "Completed"
        "CANCELLED" -> "Cancelled"
        else -> status.lowercase().replaceFirstChar { it.uppercase() }
    }

    fun ticketStatusLabel(status: String): String = when (status) {
        "QUEUED" -> "Queued"
        "PREPARING" -> "Preparing"
        "READY" -> "Ready"
        "COMPLETED" -> "Completed"
        "CANCELLED" -> "Cancelled"
        else -> status.lowercase().replaceFirstChar { it.uppercase() }
    }

    fun priorityLabel(priority: String): String = when (priority) {
        "URGENT" -> "Urgent"
        "HIGH" -> "High"
        "NORMAL" -> "Normal"
        else -> priority.lowercase().replaceFirstChar { it.uppercase() }
    }

    fun orderTypeLabel(type: String): String = when (type) {
        "DINE_IN" -> "Dine in"
        "TAKEAWAY" -> "Takeaway"
        "ROOM_SERVICE" -> "Room service"
        else -> type.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() }
    }

    fun orderSourceLabel(source: String): String = when (source) {
        "GUEST_QR" -> "QR menu"
        "WAITER" -> "Staff"
        "POS" -> "POS"
        "PHONE" -> "Phone"
        else -> source.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() }
    }

    fun paymentStatusLabel(status: String): String = when (status) {
        "PENDING" -> "Pending"
        "COMPLETED" -> "Completed"
        "FAILED" -> "Failed"
        "CANCELLED" -> "Cancelled"
        "PARTIALLY_REFUNDED" -> "Partially refunded"
        "REFUNDED" -> "Refunded"
        else -> status.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() }
    }

    fun refundStatusLabel(status: String): String = when (status) {
        "PENDING" -> "Awaiting approval"
        "APPROVED" -> "Approved"
        "REJECTED" -> "Rejected"
        "PROCESSED" -> "Refunded"
        "FAILED" -> "Failed"
        else -> status.lowercase().replace('_', ' ').replaceFirstChar { it.uppercase() }
    }

    fun roleLabel(code: String): String = when (code) {
        "BUSINESS_OWNER" -> "Business owner"
        "GENERAL_MANAGER" -> "General manager"
        "HOTEL_MANAGER" -> "Hotel manager"
        "RESTAURANT_MANAGER" -> "Restaurant manager"
        "RECEPTIONIST" -> "Receptionist"
        "CASHIER" -> "Cashier"
        "WAITER" -> "Waiter"
        "KITCHEN_STAFF" -> "Kitchen staff"
        "INVENTORY_MANAGER" -> "Inventory manager"
        "ACCOUNTANT" -> "Accountant"
        "HOUSEKEEPING_STAFF" -> "Housekeeping"
        "MAINTENANCE_STAFF" -> "Maintenance"
        "GUEST" -> "Guest"
        "PLATFORM_SUPER_ADMIN" -> "Platform administrator"
        else -> code.lowercase().split('_').joinToString(" ") { w -> w.replaceFirstChar { it.uppercase() } }
    }
}

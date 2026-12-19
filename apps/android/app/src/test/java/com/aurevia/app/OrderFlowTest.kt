package com.aurevia.app

import com.aurevia.app.domain.OrderFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OrderFlowTest {
    @Test fun confirmIsOfferedForPendingOrders() {
        val actions = OrderFlow.orderActions("PENDING", fullyPaid = false, canCancel = false)
        assertEquals(listOf("CONFIRMED"), actions.map { it.toStatus })
        assertFalse(actions.single().requiresOnline)
    }

    @Test fun servedOrderCompletesOnlyWhenFullyPaid() {
        assertEquals(emptyList<String>(), OrderFlow.orderActions("SERVED", fullyPaid = false, canCancel = false).map { it.toStatus })
        val paid = OrderFlow.orderActions("SERVED", fullyPaid = true, canCancel = false)
        assertEquals(listOf("COMPLETED"), paid.map { it.toStatus })
        assertEquals("Complete order", paid.single().label)
    }

    @Test fun kitchenDrivenStatesOfferNoWaiterActions() {
        for (status in listOf("PREPARING", "CONFIRMED", "COMPLETED", "CANCELLED")) {
            assertTrue("$status should have no non-cancel actions", OrderFlow.orderActions(status, fullyPaid = true, canCancel = false).isEmpty())
        }
        // READY means the kitchen finished; the waiter's only move is to serve it.
        val ready = OrderFlow.orderActions("READY", fullyPaid = false, canCancel = false)
        assertEquals(listOf("SERVED"), ready.map { it.toStatus })
    }

    @Test fun cancelRequiresPermissionOnlineAndOnlyForActiveOrders() {
        val cancelable = listOf("PENDING", "CONFIRMED", "PREPARING", "READY")
        for (status in cancelable) {
            val action = OrderFlow.orderActions(status, fullyPaid = false, canCancel = true).last()
            assertEquals("CANCELLED", action.toStatus)
            assertTrue(action.requiresOnline)
            assertTrue(action.destructive)
        }
        for (status in listOf("SERVED", "COMPLETED", "CANCELLED")) {
            assertTrue(OrderFlow.orderActions(status, fullyPaid = true, canCancel = true).none { it.toStatus == "CANCELLED" })
        }
    }

    @Test fun ticketActionsFollowTransitions() {
        assertEquals(listOf("PREPARING", "READY"), OrderFlow.ticketActions("QUEUED").map { it.toStatus })
        assertEquals("PREPARING", OrderFlow.ticketActions("QUEUED").first { it.primary }.toStatus)
        assertEquals(listOf("READY"), OrderFlow.ticketActions("PREPARING").map { it.toStatus })
        assertEquals(listOf("COMPLETED"), OrderFlow.ticketActions("READY").map { it.toStatus })
        assertTrue(OrderFlow.ticketActions("COMPLETED").isEmpty())
        assertTrue(OrderFlow.ticketActions("CANCELLED").isEmpty())
    }

    @Test fun onlyWaiterConfirmAndServeTransitionsAreQueueableOffline() {
        assertTrue(OrderFlow.isQueueableOrderStatus("CONFIRMED"))
        assertTrue(OrderFlow.isQueueableOrderStatus("SERVED"))
        assertTrue(OrderFlow.isQueueableOrderStatus("COMPLETED"))
        assertFalse(OrderFlow.isQueueableOrderStatus("CANCELLED"))
        assertFalse(OrderFlow.isQueueableOrderStatus("PREPARING"))
        assertFalse(OrderFlow.isQueueableOrderStatus("READY"))
    }

    @Test fun labelsAreHumanReadable() {
        assertEquals("Dine in", OrderFlow.orderTypeLabel("DINE_IN"))
        assertEquals("Takeaway", OrderFlow.orderTypeLabel("TAKEAWAY"))
        assertEquals("Room service", OrderFlow.orderTypeLabel("ROOM_SERVICE"))
        assertEquals("QR menu", OrderFlow.orderSourceLabel("GUEST_QR"))
        assertEquals("Staff", OrderFlow.orderSourceLabel("WAITER"))
        assertEquals("Pending", OrderFlow.orderStatusLabel("PENDING"))
        assertEquals("Cancelled", OrderFlow.orderStatusLabel("CANCELLED"))
        assertEquals("Not_a_status", OrderFlow.orderStatusLabel("NOT_A_STATUS"))
        assertEquals("Awaiting approval", OrderFlow.refundStatusLabel("PENDING"))
        assertEquals("Refunded", OrderFlow.refundStatusLabel("PROCESSED"))
        assertEquals("Waiter", OrderFlow.roleLabel("WAITER"))
        assertEquals("Platform administrator", OrderFlow.roleLabel("PLATFORM_SUPER_ADMIN"))
    }
}

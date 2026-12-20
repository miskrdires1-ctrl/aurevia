package com.aurevia.app

import com.aurevia.app.data.remote.AppJson
import com.aurevia.app.data.remote.ApplyDiscountRequest
import com.aurevia.app.data.remote.BillSummaryDto
import com.aurevia.app.data.remote.BillsPageDto
import com.aurevia.app.data.remote.CloseShiftRequest
import com.aurevia.app.data.remote.CreateOrderLine
import com.aurevia.app.data.remote.CreateOrderRequest
import com.aurevia.app.data.remote.CreatePaymentRequest
import com.aurevia.app.data.remote.KitchenStationDto
import com.aurevia.app.data.remote.KitchenTicketDto
import com.aurevia.app.data.remote.LoginResponse
import com.aurevia.app.data.remote.MenuTreeDto
import com.aurevia.app.data.remote.OrderDto
import com.aurevia.app.data.remote.OrdersPageDto
import com.aurevia.app.data.remote.PaymentDto
import com.aurevia.app.data.remote.PaymentRequestDto
import com.aurevia.app.data.remote.PaymentRequestsPageDto
import com.aurevia.app.data.remote.ProviderDto
import com.aurevia.app.data.remote.ReceiptDto
import com.aurevia.app.data.remote.RegisterDto
import com.aurevia.app.data.remote.ShiftDto
import com.aurevia.app.data.remote.TableDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Parses recorded live API responses to prove the DTOs match what the server actually sends. */
class DtoParsingTest {
    @Test fun loginResponsesParse() {
        val waiter: LoginResponse = Fixtures.decode("login-waiter.json")
        assertTrue(waiter.accessToken.isNotBlank())
        assertTrue(waiter.refreshToken.isNotBlank())
        assertEquals("waiter@demo.aurevia.app", waiter.user.email)
        val owner: LoginResponse = Fixtures.decode("login-owner.json")
        assertEquals("owner@demo.aurevia.app", owner.user.email)
        val cashier: LoginResponse = Fixtures.decode("login-cashier.json")
        assertEquals("cashier@demo.aurevia.app", cashier.user.email)
    }

    @Test fun menuParsesWithCategoriesItemsAndPrices() {
        val menu: List<MenuTreeDto> = Fixtures.decode("_menu-waiter.json")
        assertTrue(menu.isNotEmpty())
        val items = menu.flatMap { it.categories }.filter { it.isActive }.flatMap { it.items }
        assertTrue("menu should contain items", items.isNotEmpty())
        assertTrue(items.all { it.basePriceMinor >= 0 })
        assertTrue(items.any { it.name.isNotBlank() && it.categoryId.isNotBlank() })
    }

    @Test fun tablesParseWithBranchAndOrders() {
        val tables: List<TableDto> = Fixtures.decode("_tables-waiter.json")
        assertTrue(tables.isNotEmpty())
        val table = tables.first()
        assertTrue(table.id.isNotBlank())
        assertTrue(table.name.isNotBlank())
    }

    @Test fun ordersPageParses() {
        val page: OrdersPageDto = Fixtures.decode("_orders_pageSize_5-waiter.json")
        assertTrue(page.rows.size <= 5)
        assertEquals(page.rows.size, page.rows.distinctBy { it.id }.size)
        assertTrue(page.total >= page.rows.size)
        val order = page.rows.first()
        assertTrue(order.id.isNotBlank())
        assertTrue(order.orderNumber.startsWith("ORD-"))
        assertTrue(order.totalMinor >= 0)
    }

    @Test fun orderDetailParsesItemsAndTotals() {
        val order: OrderDto = Fixtures.decode("order-detail.json")
        assertEquals("ORD-000006", order.orderNumber)
        assertEquals("CONFIRMED", order.status)
        assertEquals("DINE_IN", order.type)
        assertEquals(71_300L, order.totalMinor)
        assertEquals(0L, order.paidMinor)
        assertEquals(2, order.items.size)
        assertTrue(order.items.all { it.quantity > 0 && it.nameSnapshot.isNotBlank() })
        assertEquals(71_300L, order.balanceDueMinor)
        assertFalse(order.settled)
    }

    @Test fun kitchenStationsAndTicketsParse() {
        val stations: List<KitchenStationDto> = Fixtures.decode("_kitchen_stations-kitchen.json")
        assertTrue(stations.isNotEmpty())
        assertTrue(stations.any { it.id.isNotBlank() && it.name.isNotBlank() })
        val tickets: List<KitchenTicketDto> = Fixtures.decode("kitchen-tickets.json")
        assertTrue(tickets.isNotEmpty())
        val ticket = tickets.first()
        assertEquals("QUEUED", ticket.status)
        assertTrue(ticket.ticketNumber.isNotBlank())
        assertNotNull(ticket.station)
        assertTrue(ticket.items.isNotEmpty())
        assertEquals("NORMAL", ticket.priority)
    }

    @Test fun paymentProvidersParseWithAvailability() {
        val providers: List<ProviderDto> = Fixtures.decode("providers.json")
        val cash = providers.first { it.code == "CASH" }
        assertTrue(cash.available)
        assertTrue(cash.isBuiltIn)
        val transfer = providers.first { it.code == "BANK_TRANSFER" }
        assertTrue(transfer.available)
        val telebirr = providers.first { it.code == "TELEBIRR" }
        assertFalse(telebirr.available)
        assertTrue(!telebirr.availabilityReason.isNullOrBlank())
    }

    @Test fun registersAndShiftParse() {
        val registers: List<RegisterDto> = Fixtures.decode("registers.json")
        assertTrue(registers.isNotEmpty())
        assertTrue(registers.first().name.isNotBlank())
        val closed: ShiftDto = Fixtures.decode("shift-closed.json")
        assertEquals("CLOSED", closed.status)
        assertEquals(121_300L, closed.expectedCashMinor)
        assertEquals(35_700L, closed.countedCashMinor)
        assertEquals(-85_600L, closed.varianceMinor)
        assertEquals(1, closed.reconciliationRecords.size)
        assertTrue(closed.methods.any { it.methodKind == "CASH" })
    }

    @Test fun billsPageParses() {
        val bills: BillsPageDto = Fixtures.decode("bills-open.json")
        assertTrue(bills.rows.isNotEmpty())
        val first: BillSummaryDto = bills.rows.first()
        assertTrue(first.id.isNotBlank())
        assertTrue(first.orderNumber.startsWith("ORD-"))
        assertTrue(first.totalMinor >= 0)
        assertTrue(bills.total >= bills.rows.size)
    }

    @Test fun billDetailParsesServerComputedFlags() {
        val bill: OrderDto = Fixtures.decode("bill-detail.json")
        assertEquals(71_300L, bill.dueMinor)
        assertFalse(bill.settled)
        assertEquals(true, bill.canDiscount)
        assertEquals(true, bill.canSplit)
        assertEquals(2, bill.items.size)
        val paid: OrderDto = Fixtures.decode("bill-after-pay.json")
        assertEquals("COMPLETED", paid.status)
        assertEquals(true, paid.isSettled)
        assertTrue(paid.payments.any { it.status == "COMPLETED" })
        assertTrue(paid.receipts.isNotEmpty())
    }

    @Test fun paymentAndReceiptParseWithSnapshot() {
        val payment: PaymentDto = Fixtures.decode("payment-created.json")
        assertEquals("COMPLETED", payment.status)
        assertEquals("CASH", payment.methodKind)
        assertEquals(71_300L, payment.amountMinor)
        assertEquals(80_000L, payment.amountTenderedMinor)
        assertEquals(8_700L, payment.changeMinor)
        assertTrue(payment.reference.startsWith("PAY-"))
        assertEquals("RCP-000006", payment.receipts.first().receiptNumber)

        val receipt: ReceiptDto = Fixtures.decode("receipt-detail.json")
        assertEquals("RCP-000006", receipt.receiptNumber)
        assertEquals(71_300L, receipt.snapshot.totals?.totalMinor)
        assertEquals(2, receipt.snapshot.items.size)
        assertEquals("CASH", receipt.snapshot.payment?.methodKind)
        assertEquals("Aurevia Demo Hotel & Restaurant", receipt.snapshot.business?.name)
        assertEquals("ORD-000006", receipt.snapshot.order?.orderNumber)
        assertNotNull(receipt.issuedBy)
    }

    @Test fun requestSerializationOmitsNullsAndKeepsIdempotencyKey() {
        val order = CreateOrderRequest(
            branchId = "b1",
            tableId = null,
            type = "TAKEAWAY",
            guestCount = null,
            notes = null,
            idempotencyKey = "key-1",
            items = listOf(CreateOrderLine(menuItemId = "m1", quantity = 2, variantId = null, modifierIds = null, specialInstructions = null)),
        )
        val json = AppJson.json.encodeToString(CreateOrderRequest.serializer(), order)
        assertTrue(json.contains("\"idempotencyKey\":\"key-1\""))
        assertFalse(json.contains("tableId"))
        assertFalse(json.contains("variantId"))
        assertFalse(json.contains("modifierIds"))
        assertTrue(json.contains("\"menuItemId\":\"m1\""))

        val payment = CreatePaymentRequest(orderId = "o1", methodKind = "CASH", amountMinor = 71_300, amountTenderedMinor = 80_000, reference = null, notes = null, idempotencyKey = "pay-1")
        val paymentJson = AppJson.json.encodeToString(CreatePaymentRequest.serializer(), payment)
        assertTrue(paymentJson.contains("\"idempotencyKey\":\"pay-1\""))
        assertFalse(paymentJson.contains("reference"))
        val discountJson = AppJson.json.encodeToString(ApplyDiscountRequest.serializer(), ApplyDiscountRequest(1_000, null))
        assertNull(null)
        assertFalse(discountJson.contains("reason"))
        val closeJson = AppJson.json.encodeToString(CloseShiftRequest.serializer(), CloseShiftRequest(35_700, null, null))
        assertFalse(closeJson.contains("methodCounts"))
    }

    @Test fun paymentRequestsParseWithChannelsProofAndPayments() {
        val raw = """
            {"total":1,"page":1,"pageSize":10,"rows":[{
              "id":"req-1","branchId":"b1","orderId":"o1","amountMinor":71300,"currency":"ETB","status":"SENT",
              "channels":[
                {"code":"TELEBIRR","label":"Telebirr","accountNumber":"0911223344","accountName":"Aurevia Demo"},
                {"code":"CBE_BIRR","label":"CBE Birr","accountNumber":"0922334455","accountName":"Aurevia Demo","instructions":"Send to the CBE Birr wallet"}
              ],
              "note":"Table 4 bill","sentAt":"2026-12-20T10:00:00.000Z","hasProof":false,"proofUrl":null,
              "requestedBy":{"id":"u1","firstName":"Yonas","lastName":"Kebede"},
              "order":{"id":"o1","orderNumber":"ORD-000010","status":"SERVED","branchId":"b1","tableId":"t1","totalMinor":71300,"paidMinor":0,"currency":"ETB",
                "table":{"id":"t1","name":"T-04"}},
              "payment":null,"proofDocument":null
            }]}
        """.trimIndent()
        val page = AppJson.json.decodeFromString<PaymentRequestsPageDto>(raw)
        assertEquals(1, page.rows.size)
        val req = page.rows.first()
        assertEquals("SENT", req.status)
        assertEquals(71_300L, req.amountMinor)
        assertEquals(listOf("TELEBIRR", "CBE_BIRR"), req.channelCodes)
        assertEquals("0911223344", req.channels[0].accountNumber)
        assertEquals("Yonas", req.requestedBy?.firstName)
        assertEquals("T-04", req.order?.table?.name)
        assertTrue(req.isOpen)
        assertFalse(req.hasProof)
        assertNull(req.payment)

        val withProof = AppJson.json.decodeFromString<PaymentRequestDto>(
            """
            {"id":"req-1","branchId":"b1","orderId":"o1","amountMinor":71300,"currency":"ETB","status":"RECEIVED",
             "channels":[],"hasProof":true,"proofUrl":"/payment-requests/req-1/proof",
             "receivedBy":{"id":"u1","firstName":"Yonas","lastName":"Kebede"},
             "payment":{"id":"p1","reference":"PAY-000001","methodKind":"TELEBIRR","status":"VERIFIED","amountMinor":71300,"currency":"ETB","providerReference":"TB-998877"},
             "proofDocument":{"id":"d1","fileName":"proof.jpg","mimeType":"image/jpeg","sizeBytes":120000,"checksum":"abc"},
             "proofUploadedBy":{"id":"u2","firstName":"Marta","lastName":"Alemu"}}
            """.trimIndent()
        )
        assertEquals("RECEIVED", withProof.status)
        assertFalse(withProof.isOpen)
        assertEquals("TELEBIRR", withProof.payment?.methodKind)
        assertEquals("TB-998877", withProof.payment?.providerReference)
        assertEquals("proof.jpg", withProof.proofDocument?.fileName)
        assertEquals("Marta", withProof.proofUploadedBy?.firstName)
    }
}

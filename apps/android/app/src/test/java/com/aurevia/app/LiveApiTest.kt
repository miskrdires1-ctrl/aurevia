package com.aurevia.app

import com.aurevia.app.core.result.ErrorKind
import com.aurevia.app.core.result.apiCall
import com.aurevia.app.data.remote.ApiClient
import com.aurevia.app.data.remote.LoginRequest
import com.aurevia.app.data.remote.MeResponse
import com.aurevia.app.data.session.InMemorySessionStorage
import com.aurevia.app.data.session.toProfile
import com.aurevia.app.domain.MobileAccess
import com.aurevia.app.domain.MobileAccessPolicy
import com.aurevia.app.domain.StaffTab
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.util.concurrent.TimeUnit

/**
 * Read-only end-to-end verification of the Android networking + DTO layer against a running
 * AUREVIA API (the seeded demo tenant). Skipped automatically when the API is not reachable.
 * Override the target with AUREVIA_API_URL and the demo password with AUREVIA_DEMO_PASSWORD.
 */
class LiveApiTest {
    private val base: String = System.getenv("AUREVIA_API_URL")?.trimEnd('/') ?: "http://localhost:4000"
    private val password: String = System.getenv("AUREVIA_DEMO_PASSWORD") ?: "AureviaDemo#2026"

    private fun reachable(): Boolean = runCatching {
        val probe = OkHttpClient.Builder()
            .connectTimeout(2, TimeUnit.SECONDS)
            .readTimeout(2, TimeUnit.SECONDS)
            .callTimeout(3, TimeUnit.SECONDS)
            .build()
        probe.newCall(Request.Builder().url("$base/api/v1/health").build()).execute().use { response ->
            response.isSuccessful && (response.body?.string() ?: "").contains("\"status\":\"ok\"")
        }
    }.getOrDefault(false)

    private class Session(val client: ApiClient, val me: MeResponse)

    private suspend fun signIn(role: String): Session {
        val storage = InMemorySessionStorage()
        val client = ApiClient(storage, base, enableLogging = false)
        val login = client.bareApi.login(LoginRequest("$role@demo.aurevia.app", password))
        storage.saveTokens(login.accessToken, login.refreshToken)
        val me = client.api.me()
        return Session(client, me)
    }

    private fun requireServer() {
        assumeTrue("AUREVIA API not reachable at $base — skipping live verification", reachable())
    }

    @Test fun waiterCanUseFloorEndpointsAndIsBlockedFromPos() = runBlocking {
        requireServer()
        val session = signIn("waiter")
        val profile = session.me.toProfile()
        assertEquals("WAITER", profile.roles.single())
        assertEquals(MobileAccess.Allowed, MobileAccessPolicy.evaluate(profile.roles, profile.permissions, profile.isPlatformAdmin))
        assertEquals(listOf(StaffTab.TABLES, StaffTab.ORDERS, StaffTab.MORE), MobileAccessPolicy.tabsFor(profile.permissions))
        assertEquals("ETB", profile.currency)

        val branchId = session.me.branches.first { it.name == "Bole Main" }.id

        val menu = session.client.api.menu(branchId)
        assertTrue("menu should have categories", menu.isNotEmpty())
        assertTrue("menu should have items", menu.flatMap { it.categories }.flatMap { it.items }.isNotEmpty())

        val tables = session.client.api.tables(branchId)
        assertTrue("tables should not be empty", tables.isNotEmpty())
        assertTrue(tables.all { it.id.isNotBlank() })

        val orders = session.client.api.orders(branchId, status = null, active = "true", search = null, page = 1, pageSize = 5)
        assertTrue(orders.rows.size <= 5)
        assertTrue(orders.total >= orders.rows.size)
        assertTrue(orders.rows.all { it.id.isNotBlank() && it.orderNumber.isNotBlank() })

        val tickets = session.client.api.kitchenTickets(branchId)
        assertTrue(tickets.all { it.id.isNotBlank() && it.ticketNumber.isNotBlank() })

        // RBAC is enforced by the server: a waiter may not read cashier registers.
        val forbidden = apiCall { session.client.api.registers(branchId) }
        assertTrue("waiter must not read POS registers", forbidden.isFailure)
        assertEquals(ErrorKind.FORBIDDEN, (forbidden.exceptionOrNull() as? com.aurevia.app.core.result.ApiException)?.kind)
    }

    @Test fun kitchenStaffReadsStationsAndTickets() = runBlocking {
        requireServer()
        val session = signIn("kitchen")
        val profile = session.me.toProfile()
        assertEquals("KITCHEN_STAFF", profile.roles.single())
        assertEquals(MobileAccess.Allowed, MobileAccessPolicy.evaluate(profile.roles, profile.permissions, profile.isPlatformAdmin))
        assertEquals(listOf(StaffTab.KITCHEN, StaffTab.MORE), MobileAccessPolicy.tabsFor(profile.permissions))
        val branchId = session.me.branches.first().id
        val stations = session.client.api.kitchenStations(branchId)
        assertTrue("kitchen stations should not be empty", stations.isNotEmpty())
        val tickets = session.client.api.kitchenTickets(branchId)
        assertTrue(tickets.all { it.status in setOf("QUEUED", "PREPARING", "READY", "COMPLETED", "CANCELLED") })
    }

    @Test fun cashierReadsPosDataAndProviders() = runBlocking {
        requireServer()
        val session = signIn("cashier")
        val profile = session.me.toProfile()
        assertEquals("CASHIER", profile.roles.single())
        assertEquals(MobileAccess.Allowed, MobileAccessPolicy.evaluate(profile.roles, profile.permissions, profile.isPlatformAdmin))
        assertEquals(listOf(StaffTab.ORDERS, StaffTab.POS, StaffTab.MORE), MobileAccessPolicy.tabsFor(profile.permissions))
        val branchId = session.me.branches.first { it.name == "Bole Main" }.id

        val registers = session.client.api.registers(branchId)
        assertTrue("registers should not be empty", registers.isNotEmpty())

        val providers = session.client.api.providers()
        val cash = providers.firstOrNull { it.code == "CASH" }
        assertTrue("CASH provider must be available", cash?.available == true)
        assertTrue(providers.any { it.available })

        val bills = session.client.api.bills(branchId, status = null, search = null, page = 1, pageSize = 5)
        assertTrue(bills.rows.size <= 5)
        assertTrue(bills.total >= bills.rows.size)
        assertTrue(bills.rows.all { it.id.isNotBlank() })

        val shiftResponse = session.client.api.currentShiftRaw(branchId)
        assertTrue("current shift endpoint should succeed", shiftResponse.isSuccessful)
        val shiftBody = shiftResponse.body()?.string().orEmpty().trim()
        if (shiftBody.startsWith("{")) {
            val shift = com.aurevia.app.data.remote.AppJson.json.decodeFromString(
                com.aurevia.app.data.remote.ShiftDto.serializer(), shiftBody,
            )
            assertEquals("OPEN", shift.status)
            assertTrue(shift.expectedCashMinor >= 0)
        }

        // The cashier role in this tenant has no kitchen permissions, so the server must deny it.
        val denied = apiCall { session.client.api.kitchenTickets(branchId) }
        if (profile.permissions.none { it == "kitchen:read" }) {
            assertTrue("cashier without kitchen:read must be denied", denied.isFailure)
            assertEquals(ErrorKind.FORBIDDEN, (denied.exceptionOrNull() as? com.aurevia.app.core.result.ApiException)?.kind)
        }
    }

    @Test fun ownerIsRedirectedToWebConsole() = runBlocking {
        requireServer()
        val session = signIn("owner")
        val profile = session.me.toProfile()
        assertEquals("BUSINESS_OWNER", profile.roles.single())
        val access = MobileAccessPolicy.evaluate(profile.roles, profile.permissions, profile.isPlatformAdmin)
        assertTrue("owner must be web-only, got $access", access is MobileAccess.WebOnly)
        assertFalse(profile.fullName.isBlank())
    }
}

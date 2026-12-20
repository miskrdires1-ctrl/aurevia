package com.aurevia.app

import com.aurevia.app.data.session.toProfile
import com.aurevia.app.domain.MobileAccess
import com.aurevia.app.domain.MobileAccessPolicy
import com.aurevia.app.domain.StaffTab
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MobileAccessTest {
    private val waiterPerms = setOf(
        "kitchen:read", "menu:read", "notifications:read", "orders:create", "orders:read",
        "orders:update", "qr:read", "tables:read", "tables:update",
    )
    private val kitchenPerms = setOf("kitchen:read", "kitchen:update", "menu:read", "notifications:read", "orders:read")
    private val cashierPerms = setOf(
        "finance:read", "menu:read", "notifications:read", "orders:create", "orders:read", "orders:update",
        "payments:create", "payments:read", "payments:verify", "pos:discount", "pos:use", "reports:read", "tables:read",
    )

    @Test fun ownersAndManagersAreSentToWebConsole() {
        for (role in listOf("BUSINESS_OWNER", "GENERAL_MANAGER", "HOTEL_MANAGER", "RESTAURANT_MANAGER")) {
            val access = MobileAccessPolicy.evaluate(listOf(role), listOf("orders:read", "pos:use", "tables:read"), isPlatformAdmin = false)
            assertTrue("$role must be web-only, got $access", access is MobileAccess.WebOnly)
        }
    }

    @Test fun financeAndBackOfficeRolesAreWebOnly() {
        for (role in listOf("ACCOUNTANT", "INVENTORY_MANAGER", "GUEST")) {
            val access = MobileAccessPolicy.evaluate(listOf(role), listOf("finance:read", "orders:read"), isPlatformAdmin = false)
            assertTrue("$role must be web-only, got $access", access is MobileAccess.WebOnly)
        }
    }

    @Test fun platformAdminsAreWebOnlyEvenWithFloorPermissions() {
        val byFlag = MobileAccessPolicy.evaluate(listOf("WAITER"), waiterPerms, isPlatformAdmin = true)
        val byRole = MobileAccessPolicy.evaluate(listOf("PLATFORM_SUPER_ADMIN"), waiterPerms, isPlatformAdmin = false)
        assertTrue(byFlag is MobileAccess.WebOnly)
        assertTrue(byRole is MobileAccess.WebOnly)
    }

    @Test fun managementPermissionsForceWebOnly() {
        val access = MobileAccessPolicy.evaluate(listOf("WAITER"), waiterPerms + "pos:refund", isPlatformAdmin = false)
        assertTrue(access is MobileAccess.WebOnly)
        val manage = MobileAccessPolicy.evaluate(emptyList(), listOf("orders:read", "finance:manage"), isPlatformAdmin = false)
        assertTrue(manage is MobileAccess.WebOnly)
    }

    @Test fun cashierConfirmingGuestPaymentsStaysOnMobileApp() {
        // Cashiers mark guest Telebirr / BOA / CBE payments received with payments:verify — that must not force web-only.
        val access = MobileAccessPolicy.evaluate(listOf("CASHIER"), cashierPerms, isPlatformAdmin = false)
        assertEquals(MobileAccess.Allowed, access)
        val verifyOnly = MobileAccessPolicy.evaluate(listOf("CASHIER"), listOf("orders:read", "payments:verify"), isPlatformAdmin = false)
        assertEquals(MobileAccess.Allowed, verifyOnly)
    }

    @Test fun accountWithoutFloorPermissionsIsWebOnly() {
        val access = MobileAccessPolicy.evaluate(listOf("HOUSEKEEPING_STAFF"), listOf("menu:read", "notifications:read"), isPlatformAdmin = false)
        assertTrue(access is MobileAccess.WebOnly)
    }

    @Test fun waiterTabs() {
        assertEquals(MobileAccess.Allowed, MobileAccessPolicy.evaluate(listOf("WAITER"), waiterPerms, isPlatformAdmin = false))
        assertEquals(listOf(StaffTab.TABLES, StaffTab.ORDERS, StaffTab.MORE), MobileAccessPolicy.tabsFor(waiterPerms))
        assertEquals(StaffTab.TABLES, MobileAccessPolicy.defaultTab(waiterPerms))
    }

    @Test fun kitchenTabs() {
        assertEquals(MobileAccess.Allowed, MobileAccessPolicy.evaluate(listOf("KITCHEN_STAFF"), kitchenPerms, isPlatformAdmin = false))
        assertEquals(listOf(StaffTab.KITCHEN, StaffTab.MORE), MobileAccessPolicy.tabsFor(kitchenPerms))
        assertEquals(StaffTab.KITCHEN, MobileAccessPolicy.defaultTab(kitchenPerms))
        // Kitchen staff never see floor tabs even if granted orders/tables reads.
        assertEquals(
            listOf(StaffTab.KITCHEN, StaffTab.MORE),
            MobileAccessPolicy.tabsFor(kitchenPerms + setOf("tables:read", "orders:create")),
        )
    }

    @Test fun cashierTabs() {
        assertEquals(MobileAccess.Allowed, MobileAccessPolicy.evaluate(listOf("CASHIER"), cashierPerms, isPlatformAdmin = false))
        // Cashiers have pos:use so they get POS instead of waiter tables.
        assertEquals(listOf(StaffTab.ORDERS, StaffTab.POS, StaffTab.MORE), MobileAccessPolicy.tabsFor(cashierPerms))
        assertEquals(StaffTab.ORDERS, MobileAccessPolicy.defaultTab(cashierPerms))
    }

    @Test fun receptionistGetsTablesAndOrders() {
        val receptionPerms = setOf("orders:read", "orders:create", "orders:update", "tables:read", "tables:update", "menu:read")
        assertEquals(MobileAccess.Allowed, MobileAccessPolicy.evaluate(listOf("RECEPTIONIST"), receptionPerms, isPlatformAdmin = false))
        assertEquals(listOf(StaffTab.TABLES, StaffTab.ORDERS, StaffTab.MORE), MobileAccessPolicy.tabsFor(receptionPerms))
        assertEquals(StaffTab.TABLES, MobileAccessPolicy.defaultTab(receptionPerms))
    }

    @Test fun readOnlyOrdersAccountStillGetsOrdersTab() {
        val perms = setOf("orders:read")
        assertEquals(MobileAccess.Allowed, MobileAccessPolicy.evaluate(emptyList(), perms, isPlatformAdmin = false))
        assertEquals(listOf(StaffTab.ORDERS, StaffTab.MORE), MobileAccessPolicy.tabsFor(perms))
        assertEquals(StaffTab.ORDERS, MobileAccessPolicy.defaultTab(perms))
    }

    @Test fun realServerProfilesMapToExpectedAccess() {
        val waiter = meFixture("me-waiter.json").toProfile()
        assertEquals("Abel Tadesse", waiter.fullName)
        assertEquals(MobileAccess.Allowed, MobileAccessPolicy.evaluate(waiter.roles, waiter.permissions, waiter.isPlatformAdmin))
        assertEquals(listOf(StaffTab.TABLES, StaffTab.ORDERS, StaffTab.MORE), MobileAccessPolicy.tabsFor(waiter.permissions))

        val kitchen = meFixture("me-kitchen.json").toProfile()
        assertEquals(MobileAccess.Allowed, MobileAccessPolicy.evaluate(kitchen.roles, kitchen.permissions, kitchen.isPlatformAdmin))
        assertEquals(listOf(StaffTab.KITCHEN, StaffTab.MORE), MobileAccessPolicy.tabsFor(kitchen.permissions))

        val cashier = meFixture("me-cashier.json").toProfile()
        assertEquals(MobileAccess.Allowed, MobileAccessPolicy.evaluate(cashier.roles, cashier.permissions, cashier.isPlatformAdmin))
        assertEquals(listOf(StaffTab.ORDERS, StaffTab.POS, StaffTab.MORE), MobileAccessPolicy.tabsFor(cashier.permissions))
        assertEquals("Cashier", cashier.roleNames.single())
        assertEquals("ETB", cashier.currency)
        assertTrue(cashier.branches.size >= 2)

        val owner = meFixture("me-owner.json").toProfile()
        assertTrue(MobileAccessPolicy.evaluate(owner.roles, owner.permissions, owner.isPlatformAdmin) is MobileAccess.WebOnly)
        assertEquals("Business owner", owner.roleNames.single())
    }
}

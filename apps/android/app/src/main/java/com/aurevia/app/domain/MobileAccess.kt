package com.aurevia.app.domain

/** Permission codes used by the staff app. Mirrors apps/api/src/rbac/rbac.constants.ts. */
object Perms {
    const val ORDERS_READ = "orders:read"
    const val ORDERS_CREATE = "orders:create"
    const val ORDERS_UPDATE = "orders:update"
    const val ORDERS_CANCEL = "orders:cancel"
    const val TABLES_READ = "tables:read"
    const val TABLES_UPDATE = "tables:update"
    const val KITCHEN_READ = "kitchen:read"
    const val KITCHEN_UPDATE = "kitchen:update"
    const val MENU_READ = "menu:read"
    const val POS_USE = "pos:use"
    const val POS_DISCOUNT = "pos:discount"
    const val POS_REFUND = "pos:refund"
    const val PAYMENTS_READ = "payments:read"
    const val PAYMENTS_CREATE = "payments:create"
    const val PAYMENTS_VERIFY = "payments:verify"
    const val PUBLIC_ORDERING = "public:ordering" // not a server permission; never granted
}

enum class StaffTab(val label: String, val title: String) {
    KITCHEN("Kitchen", "Kitchen board"),
    TABLES("Tables", "Tables"),
    ORDERS("Orders", "Orders"),
    POS("POS", "Point of sale"),
    MORE("More", "Profile & settings"),
}

sealed interface MobileAccess {
    /** The account may use the staff app; tabs are derived from its permissions. */
    data object Allowed : MobileAccess

    /** The account must use the AUREVIA web console instead of the mobile app. */
    data class WebOnly(val title: String, val message: String) : MobileAccess
}

/**
 * Decides whether an authenticated account belongs on the staff app.
 * Owners, managers and finance/admin roles run the business from the web console;
 * the mobile app is reserved for floor staff (waiters, kitchen, cashiers, reception).
 */
object MobileAccessPolicy {
    private val OWNER_AND_MANAGER_ROLES = setOf(
        "BUSINESS_OWNER", "GENERAL_MANAGER", "HOTEL_MANAGER", "RESTAURANT_MANAGER", "PLATFORM_SUPER_ADMIN",
    )
    private val BACK_OFFICE_ROLES = setOf("ACCOUNTANT", "INVENTORY_MANAGER", "GUEST")
    // payments:verify is deliberately NOT here: cashiers confirm guest payments (Telebirr / BOA / CBE) from the APK.
    private val MANAGEMENT_PERMS = setOf(
        "pos:refund", "finance:refund", "finance:manage", "payments:manage",
        "users:manage", "users:assign_role", "roles:manage", "settings:update", "branches:delete",
        "branches:manage", "subscription:manage", "audit:read",
    )

    fun evaluate(roles: List<String>, permissions: Collection<String>, isPlatformAdmin: Boolean): MobileAccess {
        if (isPlatformAdmin || roles.contains("PLATFORM_SUPER_ADMIN")) {
            return MobileAccess.WebOnly(
                title = "Use the web console",
                message = "Platform administration lives in the AUREVIA web console. The mobile app is only for hotel and restaurant floor staff.",
            )
        }
        if (roles.any { it in OWNER_AND_MANAGER_ROLES }) {
            return MobileAccess.WebOnly(
                title = "Use the web console",
                message = "Owner and manager workspaces live in the AUREVIA web console — dashboards, menu, staff, reports and settings stay on the web. The mobile app is for waiters, kitchen staff, cashiers and reception.",
            )
        }
        if (roles.any { it in BACK_OFFICE_ROLES }) {
            return MobileAccess.WebOnly(
                title = "Use the web console",
                message = "Finance, inventory and guest workspaces live in the AUREVIA web console. Sign in here with a waiter, kitchen, cashier or receptionist account.",
            )
        }
        val perms = permissions.toSet()
        if (perms.any { it in MANAGEMENT_PERMS }) {
            return MobileAccess.WebOnly(
                title = "Use the web console",
                message = "This account has management permissions, so it works from the AUREVIA web console. Sign in here with a floor-staff account.",
            )
        }
        if (tabsFor(perms).none { it != StaffTab.MORE }) {
            return MobileAccess.WebOnly(
                title = "No mobile workspace",
                message = "This account has no waiter, kitchen, cashier or front-desk permissions that the mobile app can use. Continue in the AUREVIA web console.",
            )
        }
        return MobileAccess.Allowed
    }

    /** Tabs a staff member sees, derived strictly from server-granted permissions. */
    fun tabsFor(permissions: Collection<String>): List<StaffTab> {
        val perms = permissions.toSet()
        val kitchen = Perms.KITCHEN_UPDATE in perms && Perms.KITCHEN_READ in perms
        val tabs = mutableListOf<StaffTab>()
        if (kitchen) tabs += StaffTab.KITCHEN
        if (!kitchen) {
            if (Perms.TABLES_READ in perms && Perms.ORDERS_CREATE in perms && Perms.POS_USE !in perms) {
                tabs += StaffTab.TABLES
            }
            if (Perms.ORDERS_READ in perms) tabs += StaffTab.ORDERS
            if (Perms.POS_USE in perms) tabs += StaffTab.POS
        }
        tabs += StaffTab.MORE
        return tabs
    }

    /** First tab shown after sign-in for a staff member. */
    fun defaultTab(permissions: Collection<String>): StaffTab {
        val tabs = tabsFor(permissions)
        return tabs.firstOrNull { it != StaffTab.MORE } ?: StaffTab.MORE
    }
}

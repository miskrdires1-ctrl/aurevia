package com.aurevia.app.ui.main

import android.net.Uri
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.PointOfSale
import androidx.compose.material.icons.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Restaurant
import androidx.compose.material.icons.outlined.TableRestaurant
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.aurevia.app.data.session.SessionState
import com.aurevia.app.domain.MobileAccessPolicy
import com.aurevia.app.domain.StaffTab
import com.aurevia.app.ui.kitchen.KitchenScreen
import com.aurevia.app.ui.more.MoreScreen
import com.aurevia.app.ui.order.NewOrderScreen
import com.aurevia.app.ui.orders.OrderDetailScreen
import com.aurevia.app.ui.orders.OrdersScreen
import com.aurevia.app.ui.pos.BillScreen
import com.aurevia.app.ui.pos.PosScreen
import com.aurevia.app.ui.pos.ReceiptScreen
import com.aurevia.app.ui.tables.TablesScreen
import com.aurevia.app.ui.theme.BrandDark
import com.aurevia.app.ui.theme.BrandGoldSoft
import com.aurevia.app.ui.theme.BrandMuted
import com.aurevia.app.ui.theme.BrandWarm
import com.aurevia.app.ui.theme.SurfaceLight

private object Routes {
    const val KITCHEN = "kitchen"
    const val TABLES = "tables"
    const val ORDERS = "orders"
    const val POS = "pos"
    const val MORE = "more"
    const val ORDER_DETAIL = "order/{orderId}"
    const val NEW_ORDER = "new_order?tableId={tableId}&mode={mode}"
    const val BILL = "bill/{orderId}"
    const val RECEIPT = "receipt/{receiptId}"

    fun orderDetail(orderId: String) = "order/$orderId"
    fun bill(orderId: String) = "bill/$orderId"
    fun receipt(receiptId: String) = "receipt/$receiptId"

    fun newOrder(tableId: String? = null, mode: String? = null): String {
        val params = listOfNotNull(
            tableId?.let { "tableId=${Uri.encode(it)}" },
            mode?.let { "mode=${Uri.encode(it)}" },
        ).joinToString("&")
        return if (params.isEmpty()) "new_order" else "new_order?$params"
    }
}

private fun tabRoute(tab: StaffTab): String = when (tab) {
    StaffTab.KITCHEN -> Routes.KITCHEN
    StaffTab.TABLES -> Routes.TABLES
    StaffTab.ORDERS -> Routes.ORDERS
    StaffTab.POS -> Routes.POS
    StaffTab.MORE -> Routes.MORE
}

private fun tabIcon(tab: StaffTab): ImageVector = when (tab) {
    StaffTab.KITCHEN -> Icons.Outlined.Restaurant
    StaffTab.TABLES -> Icons.Outlined.TableRestaurant
    StaffTab.ORDERS -> Icons.Outlined.ReceiptLong
    StaffTab.POS -> Icons.Outlined.PointOfSale
    StaffTab.MORE -> Icons.Outlined.MoreHoriz
}

/**
 * Staff shell: bottom tabs derived strictly from server-granted permissions, plus the detail
 * flows (order detail, new order, bill, receipt) that live above the tabs.
 */
@Composable
fun MainScreen(sessionState: SessionState.Active) {
    val profile = sessionState.profile
    val tabs = remember(profile.permissions) { MobileAccessPolicy.tabsFor(profile.permissions) }
    val startRoute = remember(profile.userId) { tabRoute(MobileAccessPolicy.defaultTab(profile.permissions)) }
    val navController = rememberNavController()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route
    val showBottomBar = tabs.any { tabRoute(it) == currentRoute }

    Scaffold(
        containerColor = BrandWarm,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = {
            if (showBottomBar) {
                NavigationBar(containerColor = SurfaceLight, tonalElevation = 0.dp) {
                    tabs.forEach { tab ->
                        val selected = tabRoute(tab) == currentRoute
                        NavigationBarItem(
                            selected = selected,
                            onClick = {
                                val route = tabRoute(tab)
                                if (route != currentRoute) {
                                    navController.navigate(route) {
                                        popUpTo(navController.graph.findStartDestination().id) { saveState = true }
                                        launchSingleTop = true
                                        restoreState = true
                                    }
                                }
                            },
                            icon = { Icon(tabIcon(tab), contentDescription = tab.title) },
                            label = { Text(tab.label, maxLines = 1) },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = BrandDark,
                                selectedTextColor = BrandDark,
                                indicatorColor = BrandGoldSoft,
                                unselectedIconColor = BrandMuted,
                                unselectedTextColor = BrandMuted,
                            ),
                        )
                    }
                }
            }
        },
    ) { innerPadding ->
        NavHost(
            navController = navController,
            startDestination = startRoute,
            modifier = Modifier.padding(innerPadding),
        ) {
            if (StaffTab.KITCHEN in tabs) {
                composable(Routes.KITCHEN) { KitchenScreen() }
            }
            if (StaffTab.TABLES in tabs) {
                composable(Routes.TABLES) {
                    TablesScreen(
                        onOpenOrder = { orderId -> navController.navigate(Routes.orderDetail(orderId)) },
                        onNewOrder = { tableId -> navController.navigate(Routes.newOrder(tableId = tableId)) },
                        onTakeaway = { navController.navigate(Routes.newOrder(mode = "takeaway")) },
                    )
                }
            }
            if (StaffTab.ORDERS in tabs) {
                composable(Routes.ORDERS) {
                    OrdersScreen(
                        onOpenOrder = { orderId -> navController.navigate(Routes.orderDetail(orderId)) },
                        onNewOrder = { navController.navigate(Routes.newOrder(mode = "takeaway")) },
                    )
                }
            }
            if (StaffTab.POS in tabs) {
                composable(Routes.POS) {
                    PosScreen(
                        onOpenBill = { orderId -> navController.navigate(Routes.bill(orderId)) },
                        onNewSale = { navController.navigate(Routes.newOrder(mode = "takeaway")) },
                    )
                }
            }
            composable(Routes.MORE) { MoreScreen() }

            composable(
                route = Routes.ORDER_DETAIL,
                arguments = listOf(navArgument("orderId") { type = NavType.StringType }),
            ) {
                OrderDetailScreen(
                    onBack = { navController.popBackStack() },
                    onOpenBill = { orderId -> navController.navigate(Routes.bill(orderId)) },
                )
            }
            composable(
                route = Routes.NEW_ORDER,
                arguments = listOf(
                    navArgument("tableId") {
                        type = NavType.StringType
                        nullable = true
                        defaultValue = null
                    },
                    navArgument("mode") {
                        type = NavType.StringType
                        nullable = true
                        defaultValue = null
                    },
                ),
            ) {
                NewOrderScreen(
                    onBack = { navController.popBackStack() },
                    onCreated = { orderId ->
                        navController.navigate(Routes.orderDetail(orderId)) {
                            popUpTo(Routes.NEW_ORDER) { inclusive = true }
                        }
                    },
                )
            }
            composable(
                route = Routes.BILL,
                arguments = listOf(navArgument("orderId") { type = NavType.StringType }),
            ) {
                BillScreen(
                    onBack = { navController.popBackStack() },
                    onOpenReceipt = { receiptId -> navController.navigate(Routes.receipt(receiptId)) },
                    onOpenBill = { orderId -> navController.navigate(Routes.bill(orderId)) },
                )
            }
            composable(
                route = Routes.RECEIPT,
                arguments = listOf(navArgument("receiptId") { type = NavType.StringType }),
            ) {
                ReceiptScreen(onBack = { navController.popBackStack() })
            }
        }
    }
}

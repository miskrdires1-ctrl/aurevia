package com.aurevia.app.ui.more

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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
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
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.aurevia.app.core.network.NetworkMonitor
import com.aurevia.app.core.result.ApiException
import com.aurevia.app.data.local.PendingActionEntity
import com.aurevia.app.data.queue.ConflictNotice
import com.aurevia.app.data.queue.PendingQueue
import com.aurevia.app.data.remote.ApiProvider
import com.aurevia.app.data.session.SessionManager
import com.aurevia.app.data.session.SessionState
import com.aurevia.app.data.session.StaffProfile
import com.aurevia.app.domain.MobileAccessPolicy
import com.aurevia.app.domain.StaffTab
import com.aurevia.app.sync.SyncScheduler
import com.aurevia.app.ui.components.AppTextField
import com.aurevia.app.ui.components.Banner
import com.aurevia.app.ui.components.BrandTopBar
import com.aurevia.app.ui.components.PrimaryButton
import com.aurevia.app.ui.components.SecondaryButton
import com.aurevia.app.ui.components.SectionCard
import com.aurevia.app.ui.components.StatusPill
import com.aurevia.app.ui.components.Tone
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
import com.aurevia.app.ui.theme.OutlineLight
import com.aurevia.app.ui.theme.Success100
import com.aurevia.app.ui.theme.Success600
import com.aurevia.app.ui.theme.SurfaceLight
import com.aurevia.app.ui.theme.Warning100
import com.aurevia.app.ui.theme.Warning600
import com.aurevia.app.util.TimeFmt
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class MoreUiState(
    val profile: StaffProfile? = null,
    val branchId: String = "",
    val branchName: String = "",
    val serverUrl: String = "",
    val online: Boolean = true,
    val pending: List<PendingActionEntity> = emptyList(),
    val conflicts: List<ConflictNotice> = emptyList(),
    val syncing: Boolean = false,
    val testing: Boolean = false,
    val changingServer: Boolean = false,
    val message: String? = null,
    val error: String? = null,
    val branchDialog: Boolean = false,
    val serverDialog: Boolean = false,
    val logoutDialog: Boolean = false,
    val logoutAllDialog: Boolean = false,
)

@HiltViewModel
class MoreViewModel @Inject constructor(
    private val session: SessionManager,
    private val queue: PendingQueue,
    private val scheduler: SyncScheduler,
    apiProvider: ApiProvider,
    network: NetworkMonitor,
) : ViewModel() {
    private val _state = MutableStateFlow(MoreUiState(serverUrl = apiProvider.currentServerUrl()))
    val state: StateFlow<MoreUiState> = _state.asStateFlow()

    init {
        scheduler.schedulePeriodic()
        viewModelScope.launch {
            session.state.collect { st ->
                if (st is SessionState.Active) {
                    _state.update {
                        it.copy(
                            profile = st.profile,
                            branchId = st.branchId,
                            branchName = st.profile.branch(st.branchId)?.name.orEmpty(),
                        )
                    }
                }
            }
        }
        viewModelScope.launch { queue.pending.collect { list -> _state.update { it.copy(pending = list) } } }
        viewModelScope.launch { queue.conflicts.collect { list -> _state.update { it.copy(conflicts = list) } } }
        viewModelScope.launch { network.isOnline.collect { on -> _state.update { it.copy(online = on) } } }
    }

    fun consumeMessage() = _state.update { it.copy(message = null, error = null) }
    fun clearError() = _state.update { it.copy(error = null) }

    fun openBranchDialog() = _state.update { it.copy(branchDialog = true) }
    fun dismissBranchDialog() = _state.update { it.copy(branchDialog = false) }

    fun selectBranch(branchId: String) {
        val name = _state.value.profile?.branch(branchId)?.name.orEmpty()
        session.setBranch(branchId)
        _state.update {
            it.copy(
                branchDialog = false,
                message = "Switched to ${name.ifBlank { "the selected branch" }}. Open tickets, orders and bills reload for this branch.",
                error = null,
            )
        }
    }

    fun openServerDialog() = _state.update { it.copy(serverDialog = true, error = null) }
    fun dismissServerDialog() {
        if (!_state.value.changingServer) _state.update { it.copy(serverDialog = false, error = null) }
    }

    fun changeServer(rawUrl: String) {
        if (_state.value.changingServer) return
        viewModelScope.launch {
            _state.update { it.copy(changingServer = true, error = null) }
            session.changeServer(rawUrl).onFailure { e ->
                _state.update { it.copy(changingServer = false, error = (e as? ApiException)?.message ?: "Couldn't change the server.") }
            }
        }
    }

    fun testConnection() {
        if (_state.value.testing) return
        viewModelScope.launch {
            _state.update { it.copy(testing = true, message = null, error = null) }
            session.testConnection(_state.value.serverUrl).fold(
                onSuccess = { text -> _state.update { it.copy(testing = false, message = text) } },
                onFailure = { e ->
                    _state.update { it.copy(testing = false, error = (e as? ApiException)?.message ?: "Can't reach the server.") }
                },
            )
        }
    }

    fun syncNow() {
        if (_state.value.syncing) return
        viewModelScope.launch {
            _state.update { it.copy(syncing = true, message = null, error = null) }
            try {
                val report = queue.drain()
                val msg = when {
                    report.synced == 0 && report.rejected == 0 && report.remaining == 0 ->
                        "Nothing to sync — all queued actions are applied."
                    report.synced == 0 && report.rejected == 0 ->
                        "Couldn't sync yet — ${report.remaining} action${if (report.remaining == 1) "" else "s"} still queued. The app retries automatically when the connection is back."
                    else -> buildString {
                        append("Synced ${report.synced} action${if (report.synced == 1) "" else "s"}.")
                        if (report.rejected > 0) append(" ${report.rejected} not applied — see below.")
                        if (report.remaining > 0) append(" ${report.remaining} still queued.")
                    }
                }
                _state.update { it.copy(syncing = false, message = msg) }
                if (report.remaining > 0) scheduler.syncNow()
            } catch (e: Exception) {
                _state.update { it.copy(syncing = false, error = "Sync failed. Please try again.") }
            }
        }
    }

    fun dismissConflict(id: String) = queue.dismissConflict(id)

    fun openLogoutDialog() = _state.update { it.copy(logoutDialog = true) }
    fun dismissLogoutDialog() = _state.update { it.copy(logoutDialog = false) }
    fun openLogoutAllDialog() = _state.update { it.copy(logoutAllDialog = true) }
    fun dismissLogoutAllDialog() = _state.update { it.copy(logoutAllDialog = false) }

    fun logout(allDevices: Boolean) {
        _state.update { it.copy(logoutDialog = false, logoutAllDialog = false) }
        viewModelScope.launch {
            session.logout(allDevices)
            // If signing out failed to reach the server the local session is still cleared; the nav host reacts to SignedOut.
        }
    }
}

private fun tabDescription(tab: StaffTab): String = when (tab) {
    StaffTab.KITCHEN -> "Kitchen board — follow tickets, start preparing, mark ready, set priorities."
    StaffTab.TABLES -> "Tables — see floor status, open tables, start orders and track active bills."
    StaffTab.ORDERS -> "Orders — search every order, update its status and take payment."
    StaffTab.POS -> "Point of sale — open and close shifts, settle bills, split, discount and handle receipts."
    StaffTab.MORE -> ""
}

@Composable
fun MoreScreen(vm: MoreViewModel = hiltViewModel()) {
    val state by vm.state.collectAsState()
    val profile = state.profile

    Column(Modifier.fillMaxSize().background(BrandWarm)) {
        BrandTopBar(
            title = "Profile & settings",
            subtitle = listOfNotNull(
                profile?.tenantName?.takeIf { it.isNotBlank() },
                state.branchName.takeIf { it.isNotBlank() },
            ).joinToString(" · ").ifBlank { null },
        )
        state.message?.let { msg ->
            Banner(
                text = msg,
                tone = Tone(Success100, Success600),
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                actionLabel = "Dismiss",
                onAction = vm::consumeMessage,
            )
        }
        state.error?.takeIf { !state.serverDialog }?.let { err ->
            Banner(
                text = err,
                tone = Tone(Danger100, Danger600),
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                actionLabel = "Dismiss",
                onAction = vm::clearError,
            )
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item(key = "profile") {
                SectionCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier.size(54.dp).background(BrandDark, CircleShape),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                profile?.initials ?: "A",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                color = BrandGold,
                            )
                        }
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(profile?.fullName ?: "Staff member", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = BrandText)
                            Text(profile?.email.orEmpty(), style = MaterialTheme.typography.bodySmall, color = BrandMuted)
                            val roles = profile?.roleNames.orEmpty()
                            if (roles.isNotEmpty()) {
                                Text(roles.joinToString(" · "), style = MaterialTheme.typography.labelMedium, color = BrandDark, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 2.dp))
                            }
                            if (!profile?.tenantName.isNullOrBlank()) {
                                Text(profile?.tenantName ?: "", style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                            }
                        }
                    }
                }
            }

            item(key = "workspace") {
                val tabs = remember(profile?.permissions) { profile?.let { MobileAccessPolicy.tabsFor(it.permissions) }.orEmpty() }
                SectionCard(title = "Your mobile workspace") {
                    val workTabs = tabs.filter { it != StaffTab.MORE }
                    if (workTabs.isEmpty()) {
                        Text("This account has no floor-staff workspaces on mobile.", style = MaterialTheme.typography.bodyMedium, color = BrandMuted)
                    } else {
                        workTabs.forEach { tab ->
                            Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.Top) {
                                Box(Modifier.padding(top = 6.dp).size(6.dp).background(BrandGold, CircleShape))
                                Spacer(Modifier.width(10.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(tab.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText)
                                    Text(tabDescription(tab), style = MaterialTheme.typography.bodySmall, color = BrandMuted)
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "Tabs come from the permissions your role grants on the server. Owners, managers, finance and admin run dashboards, menu, staff and reports in the AUREVIA web console.",
                        style = MaterialTheme.typography.labelSmall,
                        color = BrandMuted,
                    )
                }
            }

            item(key = "branch") {
                val branches = profile?.branches.orEmpty()
                SectionCard(title = "Branch") {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(state.branchName.ifBlank { "No branch selected" }, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText)
                            Text(
                                if (branches.size > 1) "${branches.size} branches available to your account" else "You're assigned to this branch",
                                style = MaterialTheme.typography.bodySmall,
                                color = BrandMuted,
                            )
                        }
                        if (branches.size > 1) {
                            SecondaryButton(text = "Switch", onClick = vm::openBranchDialog)
                        }
                    }
                }
            }

            item(key = "sync") {
                SectionCard(
                    title = "Offline sync",
                    trailing = {
                        StatusPill(
                            text = if (state.online) "Online" else "Offline",
                            tone = if (state.online) Tone(Success100, Success600) else Tone(Neutral100, Neutral600),
                        )
                    },
                ) {
                    Text(
                        "${state.pending.size} queued action${if (state.pending.size == 1) "" else "s"}",
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = BrandText,
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "Only non-financial actions are queued offline — waiter order status and kitchen ticket updates. Payments, discounts, splits, refunds and shift changes always need a live connection.",
                        style = MaterialTheme.typography.bodySmall,
                        color = BrandMuted,
                    )
                    if (state.pending.isNotEmpty()) {
                        Spacer(Modifier.height(8.dp))
                        state.pending.forEach { action ->
                            Surface(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
                                color = BrandWarm,
                                shape = RoundedCornerShape(12.dp),
                            ) {
                                Column(Modifier.padding(10.dp)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(action.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText, modifier = Modifier.weight(1f))
                                        Text("Queued ${TimeFmt.clock(action.createdAt)}", style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                                    }
                                    Text(action.description, style = MaterialTheme.typography.bodySmall, color = BrandText)
                                    if (action.attempts > 0) {
                                        Text(
                                            "Attempts: ${action.attempts}" + (action.lastError?.let { " · $it" } ?: ""),
                                            style = MaterialTheme.typography.labelSmall,
                                            color = Warning600,
                                        )
                                    }
                                }
                            }
                        }
                    }
                    if (state.conflicts.isNotEmpty()) {
                        Spacer(Modifier.height(8.dp))
                        Text("Not applied — newer data on the server", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = BrandText)
                        state.conflicts.forEach { conflict ->
                            Surface(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
                                color = Warning100,
                                contentColor = Warning600,
                                shape = RoundedCornerShape(12.dp),
                            ) {
                                Column(Modifier.padding(10.dp)) {
                                    Text("${conflict.title} — ${conflict.description}", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                                    Text(conflict.message, style = MaterialTheme.typography.bodySmall)
                                    Text(
                                        "Dismiss",
                                        style = MaterialTheme.typography.labelLarge,
                                        fontWeight = FontWeight.Bold,
                                        modifier = Modifier.clickable { vm.dismissConflict(conflict.id) }.padding(top = 6.dp),
                                    )
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    SecondaryButton(
                        text = "Sync now",
                        onClick = vm::syncNow,
                        modifier = Modifier.fillMaxWidth(),
                        enabled = state.online && !state.syncing,
                        loading = state.syncing,
                    )
                    if (!state.online) {
                        Text("You're offline — queued actions sync automatically when the connection returns.", style = MaterialTheme.typography.labelSmall, color = Warning600, modifier = Modifier.padding(top = 6.dp))
                    }
                }
            }

            item(key = "server") {
                SectionCard(title = "Server") {
                    Text(state.serverUrl, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText)
                    Text("AUREVIA staff app · v1.1.0", style = MaterialTheme.typography.labelSmall, color = BrandMuted, modifier = Modifier.padding(top = 2.dp))
                    Spacer(Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        SecondaryButton(
                            text = "Test connection",
                            onClick = vm::testConnection,
                            modifier = Modifier.weight(1f),
                            enabled = !state.testing,
                            loading = state.testing,
                        )
                        SecondaryButton(
                            text = "Change server",
                            onClick = vm::openServerDialog,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }

            item(key = "session") {
                SectionCard(title = "Session") {
                    SecondaryButton(
                        text = "Sign out",
                        onClick = vm::openLogoutDialog,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(8.dp))
                    SecondaryButton(
                        text = "Sign out on all devices",
                        onClick = vm::openLogoutAllDialog,
                        modifier = Modifier.fillMaxWidth(),
                        contentColor = Danger600,
                        borderColor = Danger600.copy(alpha = 0.5f),
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "Signing out clears cached data and any unsynced queued actions from this device.",
                        style = MaterialTheme.typography.labelSmall,
                        color = BrandMuted,
                    )
                }
            }

            item(key = "about") {
                Column(Modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("AUREVIA", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = BrandDark)
                    Text("Hospitality, beautifully connected.", style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                }
            }
        }
    }

    if (state.branchDialog) {
        val branches = profile?.branches.orEmpty()
        AlertDialog(
            onDismissRequest = vm::dismissBranchDialog,
            containerColor = SurfaceLight,
            title = { Text("Switch branch", color = BrandText) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    Text(
                        "Data for the selected branch — tables, orders, kitchen tickets, registers and bills — loads after switching.",
                        style = MaterialTheme.typography.bodySmall,
                        color = BrandMuted,
                    )
                    Spacer(Modifier.height(6.dp))
                    branches.forEach { branch ->
                        val selected = branch.id == state.branchId
                        Surface(
                            modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp).clickable { vm.selectBranch(branch.id) },
                            color = if (selected) BrandWarm else SurfaceLight,
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(1.dp, if (selected) BrandDark else OutlineLight),
                        ) {
                            Row(Modifier.padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                RadioButton(selected = selected, onClick = null, colors = RadioButtonDefaults.colors(selectedColor = BrandDark))
                                Column(Modifier.weight(1f)) {
                                    Text(branch.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = BrandText)
                                    if (branch.code.isNotBlank()) Text(branch.code, style = MaterialTheme.typography.labelSmall, color = BrandMuted)
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                SecondaryButton(text = "Close", onClick = vm::dismissBranchDialog)
            },
        )
    }

    if (state.serverDialog) {
        var urlText by rememberSaveable { mutableStateOf(state.serverUrl) }
        AlertDialog(
            onDismissRequest = vm::dismissServerDialog,
            containerColor = SurfaceLight,
            title = { Text("Change server", color = BrandText) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    Text(
                        "Changing the server signs you out and clears saved data on this device. Use the LAN address of the machine running the AUREVIA API (e.g. http://192.168.1.20:4000) or http://10.0.2.2:4000 from the Android emulator.",
                        style = MaterialTheme.typography.bodySmall,
                        color = BrandMuted,
                    )
                    Spacer(Modifier.height(10.dp))
                    AppTextField(
                        value = urlText,
                        onValueChange = { if (it.length <= 200) urlText = it },
                        label = "Server address",
                        placeholder = "http://10.0.2.2:4000",
                        enabled = !state.changingServer,
                    )
                    state.error?.let { msg ->
                        Spacer(Modifier.height(8.dp))
                        Banner(msg, Tone(Danger100, Danger600))
                    }
                }
            },
            confirmButton = {
                PrimaryButton(
                    text = "Save & sign out",
                    loading = state.changingServer,
                    enabled = !state.changingServer && urlText.isNotBlank(),
                    onClick = { vm.changeServer(urlText) },
                )
            },
            dismissButton = {
                SecondaryButton(text = "Cancel", onClick = vm::dismissServerDialog, enabled = !state.changingServer)
            },
        )
    }

    if (state.logoutDialog) {
        AlertDialog(
            onDismissRequest = vm::dismissLogoutDialog,
            containerColor = SurfaceLight,
            title = { Text("Sign out", color = BrandText) },
            text = {
                Text(
                    "Sign out on this device? Cached data and any unsynced queued actions will be cleared from this phone.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = BrandText,
                )
            },
            confirmButton = { PrimaryButton(text = "Sign out", onClick = { vm.logout(false) }) },
            dismissButton = { SecondaryButton(text = "Cancel", onClick = vm::dismissLogoutDialog) },
        )
    }

    if (state.logoutAllDialog) {
        AlertDialog(
            onDismissRequest = vm::dismissLogoutAllDialog,
            containerColor = SurfaceLight,
            title = { Text("Sign out everywhere", color = BrandText) },
            text = {
                Text(
                    "This revokes your sessions on every device, including this phone. Cached data and unsynced queued actions on this device will be cleared.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = BrandText,
                )
            },
            confirmButton = {
                PrimaryButton(text = "Sign out everywhere", onClick = { vm.logout(true) }, containerColor = Danger600)
            },
            dismissButton = { SecondaryButton(text = "Cancel", onClick = vm::dismissLogoutAllDialog) },
        )
    }
}

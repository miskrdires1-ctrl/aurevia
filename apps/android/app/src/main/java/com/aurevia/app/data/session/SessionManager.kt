package com.aurevia.app.data.session

import com.aurevia.app.core.result.ApiException
import com.aurevia.app.core.result.ErrorKind
import com.aurevia.app.core.result.apiCall
import com.aurevia.app.data.cache.OfflineCache
import com.aurevia.app.data.queue.PendingQueue
import com.aurevia.app.data.remote.ApiClient
import com.aurevia.app.data.remote.ApiProvider
import com.aurevia.app.data.remote.AppJson
import com.aurevia.app.data.remote.BranchDto
import com.aurevia.app.data.remote.LoginRequest
import com.aurevia.app.data.remote.LogoutRequest
import com.aurevia.app.data.remote.MeResponse
import com.aurevia.app.data.remote.SessionExpiryNotifier
import com.aurevia.app.domain.MobileAccess
import com.aurevia.app.domain.MobileAccessPolicy
import com.aurevia.app.domain.OrderFlow
import com.aurevia.app.domain.ServerUrl
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton

@Serializable
data class StaffProfile(
    val userId: String,
    val email: String = "",
    val firstName: String = "",
    val lastName: String = "",
    val tenantId: String = "",
    val tenantName: String = "",
    val currency: String = "ETB",
    val taxRateBps: Int = 0,
    val serviceChargeBps: Int = 0,
    val branches: List<BranchDto> = emptyList(),
    val roles: List<String> = emptyList(),
    val permissions: List<String> = emptyList(),
    val isPlatformAdmin: Boolean = false,
) {
    val fullName: String get() = listOf(firstName, lastName).filter { it.isNotBlank() }.joinToString(" ").ifBlank { email }
    val initials: String
        get() = listOf(firstName, lastName).mapNotNull { it.firstOrNull()?.uppercaseChar() }.joinToString("").ifBlank { "A" }
    val roleNames: List<String> get() = roles.map(OrderFlow::roleLabel)
    fun has(permission: String): Boolean = permission in permissions
    fun branch(id: String?): BranchDto? = branches.firstOrNull { it.id == id }
}

sealed interface SessionState {
    /** Cold start — checking the stored session before deciding which screen to show. */
    data object Loading : SessionState

    /** Not signed in. [notice] is an optional message such as an expired session. */
    data class SignedOut(val notice: String? = null) : SessionState

    /** Authenticated, but this account belongs on the web console (owner, manager, finance, admin). */
    data class WebOnly(
        val fullName: String,
        val email: String,
        val roleNames: List<String>,
        val title: String,
        val message: String,
    ) : SessionState

    /** Signed in as a staff member allowed to use the mobile app. */
    data class Active(
        val profile: StaffProfile,
        val branchId: String,
        val profileFromCache: Boolean = false,
    ) : SessionState
}

@Singleton
class SessionManager @Inject constructor(
    private val storage: SessionStorage,
    private val apiProvider: ApiProvider,
    private val cache: OfflineCache,
    private val pendingQueue: PendingQueue,
    private val expiryNotifier: SessionExpiryNotifier,
) {
    private val _state = MutableStateFlow<SessionState>(SessionState.Loading)
    val state: StateFlow<SessionState> = _state.asStateFlow()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val bootstrapStarted = AtomicBoolean(false)

    init {
        expiryNotifier.listener = { handleSessionExpired() }
    }

    /** Restores the session once at process start: tokens + cached profile, then a background refresh. */
    fun bootstrap() {
        if (!bootstrapStarted.compareAndSet(false, true)) return
        scope.launch { restore() }
    }

    private suspend fun restore() {
        if (storage.accessToken() == null) {
            _state.value = SessionState.SignedOut()
            return
        }
        val cachedProfile = storage.cachedMe()
            ?.let { runCatching { AppJson.json.decodeFromString(StaffProfile.serializer(), it) }.getOrNull() }
        if (cachedProfile != null) {
            when (val access = MobileAccessPolicy.evaluate(cachedProfile.roles, cachedProfile.permissions, cachedProfile.isPlatformAdmin)) {
                is MobileAccess.WebOnly -> {
                    clearLocalSession()
                    _state.value = SessionState.WebOnly(cachedProfile.fullName, cachedProfile.email, cachedProfile.roleNames, access.title, access.message)
                    return
                }
                MobileAccess.Allowed -> {
                    // Cached authorized data is shown immediately; the refresh below replaces it with server data.
                    _state.value = SessionState.Active(cachedProfile, resolveBranchId(cachedProfile, null), profileFromCache = true)
                }
            }
            refreshProfile()
        } else {
            refreshProfile(initial = true)
        }
    }

    /**
     * Refreshes the profile from GET /auth/me.
     * @return true when the server answered. On connectivity failure the cached profile stays active.
     */
    suspend fun refreshProfile(initial: Boolean = false): Boolean {
        val result = apiCall { apiProvider.api().me() }
        return result.fold(
            onSuccess = { me ->
                applyMe(me, signedInEmail = me.user.email)
                true
            },
            onFailure = { error ->
                val ex = error as? ApiException
                if (ex?.kind == ErrorKind.UNAUTHORIZED) {
                    clearLocalSession()
                    _state.value = SessionState.SignedOut("Your session has expired. Please sign in again.")
                } else if (ex?.kind == ErrorKind.FORBIDDEN) {
                    clearLocalSession()
                    _state.value = SessionState.SignedOut(ex.message ?: "This account can't use the app right now.")
                } else if (_state.value !is SessionState.Active) {
                    // Cold start without a cached profile and no reachable server.
                    _state.value = SessionState.SignedOut(ex?.message)
                }
                false
            },
        )
    }

    /** Signs in with email + password, then applies the mobile role gate. */
    suspend fun login(email: String, password: String): Result<Unit> = apiCall {
        val response = apiProvider.bare().login(LoginRequest(email.trim(), password))
        storage.saveTokens(response.accessToken, response.refreshToken)
        storage.saveCachedMe(null)
        val me = apiProvider.api().me()
        applyMe(me, signedInEmail = me.user.email.ifBlank { response.user.email })
    }

    private suspend fun applyMe(me: MeResponse, signedInEmail: String) {
        val profile = me.toProfile()
        when (val access = MobileAccessPolicy.evaluate(profile.roles, profile.permissions, profile.isPlatformAdmin)) {
            is MobileAccess.WebOnly -> {
                // Session is valid, but this account must use the web console: revoke it and guide the user.
                runCatching { apiProvider.api().logout(LogoutRequest(storage.refreshToken() ?: "")) }
                clearLocalSession()
                _state.value = SessionState.WebOnly(
                    fullName = profile.fullName.ifBlank { signedInEmail },
                    email = signedInEmail,
                    roleNames = profile.roleNames,
                    title = access.title,
                    message = access.message,
                )
            }
            MobileAccess.Allowed -> {
                storage.saveCachedMe(AppJson.json.encodeToString(StaffProfile.serializer(), profile))
                val previousBranch = (state.value as? SessionState.Active)?.branchId
                val branchId = resolveBranchId(profile, previousBranch)
                storage.saveBranchId(branchId)
                _state.value = SessionState.Active(profile, branchId, profileFromCache = false)
            }
        }
    }

    private fun resolveBranchId(profile: StaffProfile, preferred: String?): String {
        val candidates = listOfNotNull(preferred, storage.branchId())
        return candidates.firstOrNull { id -> profile.branches.any { it.id == id } }
            ?: profile.branches.firstOrNull()?.id
            ?: ""
    }

    fun acknowledgeWebOnly() {
        _state.value = SessionState.SignedOut()
    }

    fun setBranch(branchId: String) {
        val current = _state.value as? SessionState.Active ?: return
        if (current.profile.branches.none { it.id == branchId }) return
        storage.saveBranchId(branchId)
        _state.value = current.copy(branchId = branchId)
    }

    suspend fun logout(allDevices: Boolean = false) {
        val refresh = storage.refreshToken()
        runCatching {
            if (allDevices) apiProvider.api().logoutAll() else if (refresh != null) apiProvider.api().logout(LogoutRequest(refresh))
        }
        clearLocalSession()
        _state.value = SessionState.SignedOut()
    }

    /** Updates the server address. Any existing session belongs to the old server and is ended. */
    suspend fun changeServer(rawUrl: String): Result<String> {
        val normalized = ServerUrl.normalize(rawUrl)
            ?: return Result.failure(ApiException("Enter a valid server address, e.g. http://10.0.2.2:4000"))
        val current = apiProvider.currentServerUrl()
        if (normalized == current) return Result.success(normalized)
        runCatching {
            val refresh = storage.refreshToken()
            if (refresh != null) apiProvider.api().logout(LogoutRequest(refresh))
        }
        clearLocalSession()
        storage.saveServerUrl(normalized)
        apiProvider.rebuild(normalized)
        _state.value = SessionState.SignedOut("Server address updated. Sign in again to continue.")
        return Result.success(normalized)
    }

    /** Best-effort save of the server address from the sign-in screen (no session to end yet). */
    fun updateServerUrl(rawUrl: String): Result<String> {
        val normalized = ServerUrl.normalize(rawUrl)
            ?: return Result.failure(ApiException("Enter a valid server address, e.g. http://10.0.2.2:4000"))
        val current = apiProvider.currentServerUrl()
        if (normalized != current) {
            storage.clearSession()
            storage.saveServerUrl(normalized)
            apiProvider.rebuild(normalized)
            clearLocalDataInBackground()
        }
        return Result.success(normalized)
    }

    /** Pings GET /health on the currently configured server. */
    suspend fun testConnection(rawUrl: String? = null): Result<String> {
        val normalized = rawUrl?.let { ServerUrl.normalize(it) }
            ?: return Result.failure(ApiException("Enter a valid server address, e.g. http://10.0.2.2:4000"))
        return apiCall {
            // Test against the exact address typed, not just the saved one.
            val probe = ApiClient(storage, normalized, enableLogging = false).bareApi
            val health = probe.health()
            if (health.status == "ok") "Connected — AUREVIA API is healthy" else "Server reachable but degraded (status: ${health.status})"
        }
    }

    private fun handleSessionExpired() {
        scope.launch {
            cache.clear()
            pendingQueue.clear()
            _state.value = SessionState.SignedOut("Your session has expired. Please sign in again.")
        }
    }

    private suspend fun clearLocalSession() {
        storage.clearSession()
        runCatching { cache.clear() }
        runCatching { pendingQueue.clear() }
    }

    private fun clearLocalDataInBackground() {
        scope.launch {
            runCatching { cache.clear() }
            runCatching { pendingQueue.clear() }
        }
    }
}

fun MeResponse.toProfile(): StaffProfile = StaffProfile(
    userId = user.id,
    email = user.email,
    firstName = user.firstName,
    lastName = user.lastName,
    tenantId = tenant.id,
    tenantName = tenant.name,
    currency = tenant.currency,
    taxRateBps = tenant.taxRateBps,
    serviceChargeBps = tenant.serviceChargeBps,
    branches = branches,
    roles = roles,
    permissions = permissions,
    isPlatformAdmin = user.isPlatformAdmin,
)

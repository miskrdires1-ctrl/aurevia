package com.aurevia.app.data.session

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.aurevia.app.domain.ServerUrl
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/** Small persistent store for tokens, server address and the cached staff profile. */
interface SessionStorage {
    fun accessToken(): String?
    fun refreshToken(): String?
    fun saveTokens(access: String?, refresh: String?)
    fun serverUrl(): String
    fun saveServerUrl(url: String)
    fun cachedMe(): String?
    fun saveCachedMe(json: String?)
    fun branchId(): String?
    fun saveBranchId(id: String?)
    fun clearSession()
}

/**
 * Token store backed by EncryptedSharedPreferences (AES-256-GCM). If the keystore is unavailable
 * the store falls back to private app storage rather than crashing; tokens are never logged.
 */
@Singleton
class EncryptedSessionStorage @Inject constructor(
    @ApplicationContext context: Context,
) : SessionStorage {
    private val prefs: SharedPreferences = runCatching {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            "aurevia_session",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }.getOrElse {
        context.getSharedPreferences("aurevia_session_fallback", Context.MODE_PRIVATE)
    }

    override fun accessToken(): String? = prefs.getString(KEY_ACCESS, null)
    override fun refreshToken(): String? = prefs.getString(KEY_REFRESH, null)
    override fun saveTokens(access: String?, refresh: String?) {
        prefs.edit().putString(KEY_ACCESS, access).putString(KEY_REFRESH, refresh).apply()
    }

    override fun serverUrl(): String = prefs.getString(KEY_SERVER, null)?.takeIf { it.isNotBlank() } ?: ServerUrl.DEFAULT
    override fun saveServerUrl(url: String) {
        prefs.edit().putString(KEY_SERVER, url).apply()
    }

    override fun cachedMe(): String? = prefs.getString(KEY_ME, null)
    override fun saveCachedMe(json: String?) {
        prefs.edit().putString(KEY_ME, json).apply()
    }

    override fun branchId(): String? = prefs.getString(KEY_BRANCH, null)
    override fun saveBranchId(id: String?) {
        prefs.edit().putString(KEY_BRANCH, id).apply()
    }

    override fun clearSession() {
        prefs.edit()
            .remove(KEY_ACCESS)
            .remove(KEY_REFRESH)
            .remove(KEY_ME)
            .remove(KEY_BRANCH)
            .apply()
    }

    private companion object {
        const val KEY_ACCESS = "access_token"
        const val KEY_REFRESH = "refresh_token"
        const val KEY_SERVER = "server_url"
        const val KEY_ME = "cached_me"
        const val KEY_BRANCH = "branch_id"
    }
}

/** Non-persistent implementation for tests. */
class InMemorySessionStorage(
    private var access: String? = null,
    private var refresh: String? = null,
    private var server: String = ServerUrl.DEFAULT,
    private var me: String? = null,
    private var branch: String? = null,
) : SessionStorage {
    override fun accessToken(): String? = access
    override fun refreshToken(): String? = refresh
    override fun saveTokens(access: String?, refresh: String?) {
        this.access = access
        this.refresh = refresh
    }
    override fun serverUrl(): String = server
    override fun saveServerUrl(url: String) { server = url }
    override fun cachedMe(): String? = me
    override fun saveCachedMe(json: String?) { me = json }
    override fun branchId(): String? = branch
    override fun saveBranchId(id: String?) { branch = id }
    override fun clearSession() {
        access = null
        refresh = null
        me = null
        branch = null
    }
}

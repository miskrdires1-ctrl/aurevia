package com.aurevia.app.data.remote

import com.aurevia.app.data.session.SessionStorage
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class SessionExpiryNotifier @Inject constructor() {
    @Volatile var listener: (() -> Unit)? = null
}

/** Holds the current [ApiClient] for the configured server address; rebuilt when the address changes. */
@Singleton
class ApiProvider @Inject constructor(
    private val storage: SessionStorage,
    private val expiryNotifier: SessionExpiryNotifier,
) {
    @Volatile private var serverUrl: String = storage.serverUrl()
    @Volatile private var client: ApiClient = build(serverUrl)

    fun api(): AureviaApi = client.api
    fun bare(): AureviaApi = client.bareApi
    fun currentServerUrl(): String = serverUrl

    @Synchronized
    fun rebuild(url: String? = null) {
        if (url != null) storage.saveServerUrl(url)
        serverUrl = storage.serverUrl()
        client = build(serverUrl)
    }

    private fun build(url: String): ApiClient =
        ApiClient(storage, url, onSessionExpired = { expiryNotifier.listener?.invoke() })
}

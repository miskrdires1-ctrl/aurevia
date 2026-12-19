package com.aurevia.app.domain

import java.net.URI

/** Normalisation rules for the operator-supplied AUREVIA server address. */
object ServerUrl {
    /** Android emulator loopback to the developer machine. Physical devices should use the LAN address. */
    const val DEFAULT = "http://10.0.2.2:4000"

    /**
     * Accepts "192.168.1.20:4000", "http://10.0.2.2:4000/", "https://api.example.com/api/v1".
     * Returns a normalised origin (plus optional path prefix) without trailing slash, or null when invalid.
     */
    fun normalize(input: String): String? {
        var text = input.trim()
        if (text.isEmpty()) return null
        if (text.contains(' ')) return null
        if (!text.startsWith("http://") && !text.startsWith("https://")) {
            // Reject other schemes outright instead of turning "ftp://host" into "http://ftp//host".
            if (text.contains("://")) return null
            text = "http://$text"
        }
        val uri = runCatching { URI(text) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase()
        if (scheme != "http" && scheme != "https") return null
        val host = uri.host ?: return null
        if (host.isBlank()) return null
        if (uri.query != null || uri.fragment != null) return null
        var path = (uri.rawPath ?: "").trimEnd('/')
        if (path.endsWith("/api/v1")) path = path.removeSuffix("/api/v1")
        if (path.endsWith("/api")) path = path.removeSuffix("/api")
        val port = uri.port
        val authority = if (port > 0) "$host:$port" else host
        return "$scheme://$authority$path"
    }

    /** Retrofit base URL: must end with '/'. */
    fun baseUrl(normalized: String): String = "${normalized.trimEnd('/')}/api/v1/"

    fun isInsecure(normalized: String): Boolean = normalized.startsWith("http://")
}

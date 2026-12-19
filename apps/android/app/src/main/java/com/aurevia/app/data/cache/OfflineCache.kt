package com.aurevia.app.data.cache

import com.aurevia.app.core.result.ApiException
import com.aurevia.app.core.result.toApiException
import com.aurevia.app.data.local.AppDatabase
import com.aurevia.app.data.local.CacheEntryEntity
import com.aurevia.app.data.remote.AppJson
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.KSerializer
import javax.inject.Inject
import javax.inject.Singleton

/** Result of a cached read: either fresh from the server or served from the last saved response. */
sealed interface Loaded<out T> {
    val data: T
    data class Fresh<T>(override val data: T) : Loaded<T>
    data class Cached<T>(override val data: T, val cachedAt: Long) : Loaded<T>
}

fun <T, R> Loaded<T>.map(transform: (T) -> R): Loaded<R> = when (this) {
    is Loaded.Fresh -> Loaded.Fresh(transform(data))
    is Loaded.Cached -> Loaded.Cached(transform(data), cachedAt)
}

/**
 * Thin Room-backed response cache. Screens show cached data only when the network is unreachable
 * (or at cold start while a refresh is in flight); a fresh server response always wins and
 * replaces the cache entry.
 */
@Singleton
class OfflineCache @Inject constructor(db: AppDatabase) {
    private val dao = db.cacheDao()

    suspend fun put(key: String, json: String) {
        dao.put(CacheEntryEntity(cacheKey = key, payload = json, updatedAt = System.currentTimeMillis()))
    }

    suspend fun get(key: String): CacheEntryEntity? = dao.get(key)

    suspend fun remove(key: String) = dao.remove(key)

    suspend fun removeByPrefix(prefix: String) = dao.removeByPrefix(prefix)

    suspend fun clear() = dao.clear()

    suspend fun <T> putValue(key: String, serializer: KSerializer<T>, value: T) {
        put(key, AppJson.json.encodeToString(serializer, value))
    }

    suspend fun <T> getValue(key: String, serializer: KSerializer<T>): Loaded.Cached<T>? {
        val entry = dao.get(key) ?: return null
        val decoded = runCatching { AppJson.json.decodeFromString(serializer, entry.payload) }.getOrNull() ?: return null
        return Loaded.Cached(decoded, entry.updatedAt)
    }
}

/**
 * Network-first read: fetches fresh data and caches it; if the failure is a connectivity failure
 * and a cached copy exists, the cached copy is returned instead. Server errors and permission
 * errors are never masked by stale cache data.
 */
suspend fun <T> OfflineCache.load(key: String, serializer: KSerializer<T>, fetch: suspend () -> T): Loaded<T> {
    return try {
        val fresh = fetch()
        put(key, AppJson.json.encodeToString(serializer, fresh))
        Loaded.Fresh(fresh)
    } catch (c: CancellationException) {
        throw c
    } catch (t: Throwable) {
        val ex = t.toApiException()
        if (ex is ApiException && ex.kind.isConnectivity) {
            getValue(key, serializer) ?: throw ex
        } else {
            throw ex
        }
    }
}

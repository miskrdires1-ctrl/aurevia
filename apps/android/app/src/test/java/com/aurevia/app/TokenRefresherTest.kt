package com.aurevia.app

import com.aurevia.app.data.remote.LoginResponse
import com.aurevia.app.data.remote.LoginUserDto
import com.aurevia.app.data.remote.TokenRefresher
import com.aurevia.app.data.session.InMemorySessionStorage
import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class TokenRefresherTest {
    private fun login(access: String, refresh: String) =
        LoginResponse(accessToken = access, refreshToken = refresh, user = LoginUserDto(id = "u1", email = "waiter@demo.aurevia.app"))

    private fun httpError(code: Int): HttpException {
        val body = "{\"message\":\"Invalid refresh token\"}".toResponseBody("application/json".toMediaType())
        return HttpException(Response.error<Any>(code, body))
    }

    @Test fun rotatesTokensAndSavesTheNewPair() {
        val storage = InMemorySessionStorage(access = "old-access", refresh = "refresh-1")
        val calls = AtomicInteger()
        var expired = false
        val refresher = TokenRefresher(
            storage = storage,
            refreshCall = { token ->
                calls.incrementAndGet()
                assertEquals("refresh-1", token)
                login("new-access", "refresh-2")
            },
            onSessionExpired = { expired = true },
        )
        assertEquals("new-access", refresher.refreshBlocking("old-access"))
        assertEquals(1, calls.get())
        assertEquals("new-access", storage.accessToken())
        assertEquals("refresh-2", storage.refreshToken())
        assertFalse(expired)
    }

    @Test fun reusesTokenAlreadyRefreshedByAnotherRequest() {
        val storage = InMemorySessionStorage(access = "fresh-access", refresh = "refresh-2")
        val calls = AtomicInteger()
        val refresher = TokenRefresher(storage, { calls.incrementAndGet(); login("x", "y") }, {})
        assertEquals("fresh-access", refresher.refreshBlocking("stale-access"))
        assertEquals(0, calls.get())
    }

    @Test fun concurrentCallersShareOneRefresh() {
        val storage = InMemorySessionStorage(access = "old-access", refresh = "refresh-1")
        val calls = AtomicInteger()
        val refresher = TokenRefresher(
            storage = storage,
            refreshCall = {
                calls.incrementAndGet()
                Thread.sleep(150)
                login("new-access", "refresh-2")
            },
            onSessionExpired = {},
        )
        val threads = 8
        val pool = Executors.newFixedThreadPool(threads)
        val ready = CountDownLatch(threads)
        val start = CountDownLatch(1)
        val results = java.util.Collections.synchronizedList(mutableListOf<String?>())
        repeat(threads) {
            pool.execute {
                ready.countDown()
                start.await()
                results += refresher.refreshBlocking("old-access")
            }
        }
        ready.await(5, TimeUnit.SECONDS)
        start.countDown()
        pool.shutdown()
        assertTrue(pool.awaitTermination(10, TimeUnit.SECONDS))
        assertEquals(1, calls.get())
        assertEquals(threads, results.size)
        assertTrue(results.all { it == "new-access" })
        assertEquals("refresh-2", storage.refreshToken())
    }

    @Test fun missingRefreshTokenExpiresTheSession() {
        val storage = InMemorySessionStorage(access = "old-access", refresh = null)
        var expired = false
        val refresher = TokenRefresher(storage, { login("x", "y") }, { expired = true })
        assertNull(refresher.refreshBlocking("old-access"))
        assertTrue(expired)
        assertNull(storage.accessToken())
    }

    @Test fun rejectedRefreshExpiresTheSession() {
        for (code in listOf(400, 401, 403)) {
            val storage = InMemorySessionStorage(access = "old-access", refresh = "bad-refresh")
            var expired = false
            val refresher = TokenRefresher(storage, { throw httpError(code) }, { expired = true })
            assertNull(refresher.refreshBlocking("old-access"))
            assertTrue("HTTP $code must expire the session", expired)
            assertNull(storage.refreshToken())
        }
    }

    @Test fun serverErrorKeepsTokensForLaterRetry() {
        val storage = InMemorySessionStorage(access = "old-access", refresh = "refresh-1")
        var expired = false
        val refresher = TokenRefresher(storage, { throw httpError(500) }, { expired = true })
        assertNull(refresher.refreshBlocking("old-access"))
        assertFalse(expired)
        assertEquals("refresh-1", storage.refreshToken())
    }

    @Test fun offlineRefreshKeepsTokensAndDoesNotExpire() {
        val storage = InMemorySessionStorage(access = "old-access", refresh = "refresh-1")
        var expired = false
        val refresher = TokenRefresher(storage, { throw IOException("offline") }, { expired = true })
        assertNull(refresher.refreshBlocking("old-access"))
        assertFalse(expired)
        assertEquals("refresh-1", storage.refreshToken())
        assertEquals("old-access", storage.accessToken())
    }

    @Test fun blockingRefreshCanBeCalledFromCoroutineContext() = runBlocking {
        val storage = InMemorySessionStorage(access = "old-access", refresh = "refresh-1")
        val refresher = TokenRefresher(storage, { login("new-access", "refresh-2") }, {})
        assertEquals("new-access", refresher.refreshBlocking("old-access"))
    }
}

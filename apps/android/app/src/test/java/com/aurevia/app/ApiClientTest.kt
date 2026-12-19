package com.aurevia.app

import com.aurevia.app.core.result.ApiException
import com.aurevia.app.core.result.ErrorKind
import com.aurevia.app.core.result.apiCall
import com.aurevia.app.core.result.parseErrorEnvelope
import com.aurevia.app.core.result.toApiException
import com.aurevia.app.data.remote.ApiClient
import com.aurevia.app.data.session.InMemorySessionStorage
import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

class ApiClientTest {
    private lateinit var server: MockWebServer
    private lateinit var storage: InMemorySessionStorage
    private var expiredCount = 0
    private lateinit var client: ApiClient

    private fun json(body: String, code: Int = 200) =
        MockResponse().setResponseCode(code).setHeader("Content-Type", "application/json").setBody(body)

    @Before fun setUp() {
        server = MockWebServer()
        server.start()
        storage = InMemorySessionStorage(access = "access-1", refresh = "refresh-1")
        expiredCount = 0
        val base = server.url("/").toString().trimEnd('/')
        client = ApiClient(storage, base, onSessionExpired = { expiredCount++ }, enableLogging = false)
    }

    @After fun tearDown() {
        server.shutdown()
    }

    @Test fun healthWorksWithoutBearerToken() = runBlocking {
        server.enqueue(json("{\"status\":\"ok\",\"db\":\"ok\"}"))
        val health = client.bareApi.health()
        assertEquals("ok", health.status)
        val request = server.takeRequest()
        assertEquals("/api/v1/health", request.path)
        assertNull(request.getHeader("Authorization"))
    }

    @Test fun authenticatedCallsCarryBearerToken() = runBlocking {
        server.enqueue(json("[]"))
        val stations = client.api.kitchenStations("b1")
        assertTrue(stations.isEmpty())
        val request = server.takeRequest()
        assertEquals("Bearer access-1", request.getHeader("Authorization"))
        assertEquals("/api/v1/kitchen/stations?branchId=b1", request.path)
    }

    @Test fun unauthorizedResponseTriggersRefreshAndRetriesOnce() = runBlocking {
        server.enqueue(json("{\"message\":\"Unauthorized\"}", code = 401))
        server.enqueue(json("{\"accessToken\":\"access-2\",\"refreshToken\":\"refresh-2\",\"user\":{\"id\":\"u1\",\"email\":\"waiter@demo.aurevia.app\"}}"))
        server.enqueue(json("[]"))

        val stations = client.api.kitchenStations("b1")
        assertTrue(stations.isEmpty())

        val first = server.takeRequest()
        assertEquals("Bearer access-1", first.getHeader("Authorization"))
        val refresh = server.takeRequest()
        assertEquals("/api/v1/auth/refresh", refresh.path)
        assertTrue(refresh.body.readUtf8().contains("refresh-1"))
        val retried = server.takeRequest()
        assertEquals("/api/v1/kitchen/stations?branchId=b1", retried.path)
        assertEquals("Bearer access-2", retried.getHeader("Authorization"))

        assertEquals("access-2", storage.accessToken())
        assertEquals("refresh-2", storage.refreshToken())
        assertEquals(0, expiredCount)
    }

    @Test fun rejectedRefreshClearsSessionAndNotifiesExpiry() = runBlocking {
        server.enqueue(json("{\"message\":\"Unauthorized\"}", code = 401))
        server.enqueue(json("{\"message\":\"Refresh token reuse detected\"}", code = 401))

        val result = apiCall { client.api.kitchenStations("b1") }
        assertTrue(result.isFailure)
        assertEquals(1, expiredCount)
        assertNull(storage.accessToken())
        assertNull(storage.refreshToken())
        val first = server.takeRequest()
        assertEquals("/api/v1/kitchen/stations?branchId=b1", first.path)
        assertEquals("Bearer access-1", first.getHeader("Authorization"))
        val refresh = server.takeRequest()
        assertEquals("/api/v1/auth/refresh", refresh.path)
        assertTrue(refresh.body.readUtf8().contains("refresh-1"))
        assertEquals("no retry after a rejected refresh", 2, server.requestCount)
    }

    @Test fun errorEnvelopeIsExtracted() {
        assertEquals("Invalid credentials", parseErrorEnvelope("{\"message\":\"Invalid credentials\",\"statusCode\":401}"))
        assertEquals("name must not be empty\nprice must be positive", parseErrorEnvelope("{\"message\":[\"name must not be empty\",\"price must be positive\"]}"))
        assertNull(parseErrorEnvelope("not json"))
        assertNull(parseErrorEnvelope(null))
    }

    @Test fun httpErrorsMapToFriendlyApiExceptions() {
        fun http(code: Int, body: String = "{\"message\":\"Server said no\"}"): HttpException =
            HttpException(Response.error<Any>(code, body.toResponseBody("application/json".toMediaType())))

        val conflict = http(409).toApiException()
        assertEquals(ErrorKind.CONFLICT, conflict.kind)
        assertEquals("Server said no", conflict.message)
        assertFalse(conflict.kind.isConnectivity)

        val forbidden = http(403, "garbage").toApiException()
        assertEquals(ErrorKind.FORBIDDEN, forbidden.kind)
        assertEquals("Your account is not allowed to do that.", forbidden.message)

        val validation = http(422, "{\"message\":[\"amountMinor must be positive\"]}").toApiException()
        assertEquals(ErrorKind.VALIDATION, validation.kind)
        assertEquals("amountMinor must be positive", validation.message)

        val serverError = http(503, "{}").toApiException()
        assertEquals(ErrorKind.SERVER, serverError.kind)
        assertTrue(serverError.message!!.contains("503"))

        val offline = java.net.UnknownHostException("no dns").toApiException()
        assertEquals(ErrorKind.NETWORK, offline.kind)
        assertTrue(offline.kind.isConnectivity)

        val timeout = java.net.SocketTimeoutException("slow").toApiException()
        assertEquals(ErrorKind.TIMEOUT, timeout.kind)
        assertTrue(timeout.kind.isConnectivity)

        val passThrough = ApiException("original", status = 400, kind = ErrorKind.VALIDATION).toApiException()
        assertNotNull(passThrough)
        assertEquals("original", passThrough.message)
    }
}

package com.aurevia.app.data.remote

import com.aurevia.app.data.session.SessionStorage
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.ResponseBody
import okhttp3.Authenticator
import okhttp3.Route
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.HttpException
import retrofit2.Response as RetrofitResponse
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Shared JSON configuration: tolerant of new server fields, omits nulls/defaults when sending. */
object AppJson {
    val json: Json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        encodeDefaults = false
        isLenient = true
        coerceInputValues = true
    }
}

interface AureviaApi {
    @GET("health") suspend fun health(): HealthDto

    @POST("auth/login") suspend fun login(@Body body: LoginRequest): LoginResponse
    @POST("auth/refresh") suspend fun refresh(@Body body: RefreshRequest): LoginResponse
    @POST("auth/logout") suspend fun logout(@Body body: LogoutRequest): SimpleOk
    @POST("auth/logout-all") suspend fun logoutAll(): SimpleOk
    @GET("auth/me") suspend fun me(): MeResponse

    @GET("menu") suspend fun menu(@Query("branchId") branchId: String): List<MenuTreeDto>

    @GET("tables") suspend fun tables(@Query("branchId") branchId: String): List<TableDto>

    @GET("orders") suspend fun orders(
        @Query("branchId") branchId: String?,
        @Query("status") status: String? = null,
        @Query("active") active: String? = null,
        @Query("search") search: String? = null,
        @Query("page") page: Int? = null,
        @Query("pageSize") pageSize: Int? = null,
    ): OrdersPageDto
    @GET("orders/{id}") suspend fun order(@Path("id") id: String): OrderDto
    @POST("orders") suspend fun createOrder(@Body body: CreateOrderRequest): OrderDto
    @PATCH("orders/{id}/status") suspend fun updateOrderStatus(@Path("id") id: String, @Body body: UpdateOrderStatusRequest): OrderDto

    @GET("kitchen/stations") suspend fun kitchenStations(@Query("branchId") branchId: String): List<KitchenStationDto>
    @GET("kitchen/tickets") suspend fun kitchenTickets(
        @Query("branchId") branchId: String? = null,
        @Query("stationId") stationId: String? = null,
        @Query("status") status: String? = null,
    ): List<KitchenTicketDto>
    @PATCH("kitchen/tickets/{id}/status") suspend fun updateTicketStatus(@Path("id") id: String, @Body body: UpdateTicketStatusRequest): KitchenTicketDto
    @PATCH("kitchen/tickets/{id}/priority") suspend fun updateTicketPriority(@Path("id") id: String, @Body body: UpdateTicketPriorityRequest): KitchenTicketDto

    @GET("pos/registers") suspend fun registers(@Query("branchId") branchId: String): List<RegisterDto>
    /** The server replies 200 with an empty body when no shift is open, so the raw body is parsed manually. */
    @GET("pos/shifts/current") suspend fun currentShiftRaw(@Query("branchId") branchId: String? = null): RetrofitResponse<ResponseBody>
    @POST("pos/shifts") suspend fun openShift(@Body body: OpenShiftRequest): ShiftDto
    @POST("pos/shifts/{id}/close") suspend fun closeShift(@Path("id") id: String, @Body body: CloseShiftRequest): ShiftDto
    @GET("pos/shifts/{id}") suspend fun shift(@Path("id") id: String): ShiftDto
    @GET("pos/bills") suspend fun bills(
        @Query("branchId") branchId: String? = null,
        @Query("status") status: String? = null,
        @Query("search") search: String? = null,
        @Query("page") page: Int? = null,
        @Query("pageSize") pageSize: Int? = null,
    ): BillsPageDto
    @GET("pos/bills/{orderId}") suspend fun bill(@Path("orderId") orderId: String): OrderDto
    @POST("pos/bills/{orderId}/discount") suspend fun applyDiscount(@Path("orderId") orderId: String, @Body body: ApplyDiscountRequest): OrderDto
    @POST("pos/bills/{orderId}/split") suspend fun splitBill(@Path("orderId") orderId: String, @Body body: SplitBillRequest): SplitBillResponse

    @GET("payments/providers") suspend fun providers(): List<ProviderDto>
    @POST("payments") suspend fun createPayment(@Header("Idempotency-Key") idempotencyKey: String, @Body body: CreatePaymentRequest): PaymentDto
    @POST("payments/{id}/cancel") suspend fun cancelPayment(@Path("id") id: String, @Body body: CancelPaymentRequest): PaymentDto

    @GET("receipts/{id}") suspend fun receipt(@Path("id") id: String): ReceiptDto
    @GET("payments") suspend fun paymentsByOrder(
        @Query("orderId") orderId: String,
        @Query("page") page: Int = 1,
        @Query("pageSize") pageSize: Int = 50,
    ): PaymentsPageDto
    @GET("receipts") suspend fun receiptsByOrder(
        @Query("orderId") orderId: String,
        @Query("page") page: Int = 1,
        @Query("pageSize") pageSize: Int = 50,
    ): ReceiptsPageDto
    @POST("refunds") suspend fun createRefund(@Body body: CreateRefundRequest): RefundDto

    @GET("payment-requests") suspend fun paymentRequests(
        @Query("orderId") orderId: String,
        @Query("page") page: Int = 1,
        @Query("pageSize") pageSize: Int = 10,
    ): PaymentRequestsPageDto
    @POST("payment-requests") suspend fun sendPaymentRequest(@Body body: CreateGuestPaymentRequest): PaymentRequestDto
    @POST("payment-requests/{id}/receive") suspend fun receivePaymentRequest(@Path("id") id: String, @Body body: ReceiveGuestPaymentRequest): PaymentRequestDto
    @POST("payment-requests/{id}/proof") suspend fun uploadPaymentProof(@Path("id") id: String, @Body body: UploadGuestPaymentProofRequest): PaymentRequestDto
    @POST("payment-requests/{id}/cancel") suspend fun cancelGuestPaymentRequest(@Path("id") id: String, @Body body: CancelGuestPaymentRequest): PaymentRequestDto
    @GET("payment-requests/{id}/proof") suspend fun paymentProof(@Path("id") id: String): ResponseBody
}

/**
 * Exchanges the rotating refresh token for a new token pair. A mutex makes refresh single-flight:
 * concurrent 401s wait for the first refresh and then reuse its access token instead of burning
 * the (single-use) refresh token twice.
 */
class TokenRefresher(
    private val storage: SessionStorage,
    private val refreshCall: suspend (String) -> LoginResponse,
    private val onSessionExpired: () -> Unit,
) {
    private val mutex = Mutex()

    /** Returns a usable access token, or null when the session cannot be recovered. */
    fun refreshBlocking(failedAccessToken: String?): String? = runBlocking {
        mutex.withLock {
            val current = storage.accessToken()
            if (current != null && current != failedAccessToken) return@withLock current
            val refresh = storage.refreshToken()
            if (refresh.isNullOrBlank()) {
                expire()
                return@withLock null
            }
            try {
                val result = refreshCall(refresh)
                storage.saveTokens(result.accessToken, result.refreshToken)
                result.accessToken
            } catch (e: HttpException) {
                if (e.code() in setOf(400, 401, 403)) {
                    expire()
                    null
                } else {
                    null
                }
            } catch (e: IOException) {
                // Offline: keep the stored tokens so the next attempt online can refresh.
                null
            } catch (e: Exception) {
                null
            }
        }
    }

    private fun expire() {
        storage.clearSession()
        onSessionExpired()
    }
}

class TokenAuthenticator(private val refresher: TokenRefresher) : Authenticator {
    override fun authenticate(route: Route?, response: Response): Request? {
        if (response.priorResponse != null) return null
        val failed = response.request.header("Authorization")?.removePrefix("Bearer ")
        val token = refresher.refreshBlocking(failed) ?: return null
        return response.request.newBuilder().header("Authorization", "Bearer $token").build()
    }
}

private typealias Request = okhttp3.Request

/** Builds the Retrofit services for one server address. [api] adds the bearer token + refresh; [bareApi] does not. */
class ApiClient(
    private val storage: SessionStorage,
    val serverUrl: String,
    onSessionExpired: () -> Unit = {},
    enableLogging: Boolean = true,
) {
    private val baseHttp: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .callTimeout(35, TimeUnit.SECONDS)
        .apply {
            if (enableLogging) {
                // BASIC logs only method, URL and response line — never headers or bodies (no tokens, no passwords).
                addInterceptor(HttpLoggingInterceptor().apply { level = HttpLoggingInterceptor.Level.BASIC })
            }
        }
        .build()

    val bareApi: AureviaApi = retrofit(baseHttp)

    private val refresher = TokenRefresher(
        storage = storage,
        refreshCall = { refreshToken -> bareApi.refresh(RefreshRequest(refreshToken)) },
        onSessionExpired = onSessionExpired,
    )

    private val authedHttp: OkHttpClient = baseHttp.newBuilder()
        .addInterceptor { chain ->
            val request = chain.request()
            val token = storage.accessToken()
            val withAuth = if (token != null && request.header("Authorization") == null) {
                request.newBuilder().header("Authorization", "Bearer $token").build()
            } else {
                request
            }
            chain.proceed(withAuth)
        }
        .authenticator(TokenAuthenticator(refresher))
        .build()

    val api: AureviaApi = retrofit(authedHttp)

    private fun retrofit(client: OkHttpClient): AureviaApi =
        Retrofit.Builder()
            .baseUrl(com.aurevia.app.domain.ServerUrl.baseUrl(serverUrl))
            .client(client)
            .addConverterFactory(AppJson.json.asConverterFactory("application/json".toMediaType()))
            .build()
            .create(AureviaApi::class.java)
}

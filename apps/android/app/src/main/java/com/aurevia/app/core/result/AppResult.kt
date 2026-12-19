package com.aurevia.app.core.result

import kotlinx.coroutines.CancellationException
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import okhttp3.ResponseBody
import retrofit2.HttpException
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLException

enum class ErrorKind {
    NETWORK, TIMEOUT, UNAUTHORIZED, FORBIDDEN, CONFLICT, VALIDATION, NOT_FOUND, SERVER, UNKNOWN;

    /** True when the request may have reached the server but the response did not arrive safely. */
    val isConnectivity: Boolean get() = this == NETWORK || this == TIMEOUT
}

class ApiException(
    message: String,
    val status: Int? = null,
    val kind: ErrorKind = ErrorKind.UNKNOWN,
    cause: Throwable? = null,
) : Exception(message, cause)

private val errorJson = Json { ignoreUnknownKeys = true; isLenient = true }

/** Extracts the human message from a NestJS error envelope, handling string or string[] messages. */
fun parseErrorEnvelope(raw: String?): String? {
    if (raw.isNullOrBlank()) return null
    return runCatching {
        val element = errorJson.parseToJsonElement(raw)
        if (element !is JsonObject) return@runCatching null
        when (val message = element["message"]) {
            is JsonPrimitive -> message.contentOrNull
            is JsonArray -> message.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.joinToString("\n").ifBlank { null }
            else -> (element["error"] as? JsonPrimitive)?.contentOrNull
        }
    }.getOrNull()
}

private fun ResponseBody?.safeString(): String? = runCatching { this?.string() }.getOrNull()

fun Throwable.toApiException(): ApiException = when (this) {
    is ApiException -> this
    is HttpException -> {
        val status = code()
        val envelope = parseErrorEnvelope(response()?.errorBody().safeString())
        val kind = when (status) {
            400, 422 -> ErrorKind.VALIDATION
            401 -> ErrorKind.UNAUTHORIZED
            403 -> ErrorKind.FORBIDDEN
            404 -> ErrorKind.NOT_FOUND
            409 -> ErrorKind.CONFLICT
            in 500..599 -> ErrorKind.SERVER
            else -> ErrorKind.UNKNOWN
        }
        val fallback = when (kind) {
            ErrorKind.UNAUTHORIZED -> "Your session is no longer valid. Please sign in again."
            ErrorKind.FORBIDDEN -> "Your account is not allowed to do that."
            ErrorKind.NOT_FOUND -> "That record could not be found."
            ErrorKind.CONFLICT -> "That action conflicts with the current state on the server."
            ErrorKind.VALIDATION -> "The server rejected the request. Check the details and try again."
            ErrorKind.SERVER -> "The AUREVIA server ran into a problem ($status). Please try again."
            else -> "Request failed ($status)."
        }
        ApiException(envelope ?: fallback, status, kind, this)
    }
    is SocketTimeoutException -> ApiException(
        "The server took too long to respond. Check the connection and try again.",
        kind = ErrorKind.TIMEOUT, cause = this,
    )
    is UnknownHostException, is java.net.ConnectException, is SSLException -> ApiException(
        "Can't reach the AUREVIA server. Check your connection and the server address.",
        kind = ErrorKind.NETWORK, cause = this,
    )
    is IOException -> ApiException(
        "Can't reach the AUREVIA server. You appear to be offline.",
        kind = ErrorKind.NETWORK, cause = this,
    )
    is SerializationException -> ApiException(
        "The server sent a response this app could not read. Make sure the server is up to date.",
        kind = ErrorKind.UNKNOWN, cause = this,
    )
    else -> ApiException(message ?: "Something went wrong. Please try again.", kind = ErrorKind.UNKNOWN, cause = this)
}

/** Runs an API call, converting failures into [ApiException] without swallowing coroutine cancellation. */
suspend fun <T> apiCall(block: suspend () -> T): Result<T> = try {
    Result.success(block())
} catch (c: CancellationException) {
    throw c
} catch (t: Throwable) {
    Result.failure(t.toApiException())
}

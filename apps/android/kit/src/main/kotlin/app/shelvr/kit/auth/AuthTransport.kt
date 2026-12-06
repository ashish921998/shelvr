package app.shelvr.kit.auth

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.encodeToJsonElement

@Serializable
data class SignInRequest(
    val provider: String? = null,
    val params: Map<String, String>? = null,
    val verifier: String? = null,
    val refreshToken: String? = null,
) {
    override fun toString(): String =
        "SignInRequest(provider=$provider, params=${params?.keys}, verifier=${verifier?.let { "redacted" }}, " +
            "refreshToken=${refreshToken?.let { "redacted" }})"
}

@Serializable
data class SignInResponse(
    val tokens: AuthTokens? = null,
    val redirect: String? = null,
    val verifier: String? = null,
) {
    override fun toString(): String =
        "SignInResponse(tokens=$tokens, redirect=${redirect?.let { "redacted" }}, verifier=${verifier?.let { "redacted" }})"
}

interface AuthTransport {
    suspend fun signIn(request: SignInRequest): SignInResponse

    suspend fun signOut(token: String)
}

sealed class ConvexCallException(message: String) : IOException(message) {
    class Server(message: String) : ConvexCallException(message)

    class BadResponse(val status: Int) : ConvexCallException("Unexpected response $status")
}

class ConvexHttpAuthTransport(deployment: URI) : AuthTransport {
    private val endpoint = deployment.resolve("/api/action").toURL()

    override suspend fun signIn(request: SignInRequest): SignInResponse {
        val value = call("auth:signIn", json.encodeToJsonElement(request)) ?: throw ConvexCallException.Server("empty reply")
        return runCatching { json.decodeFromJsonElement(SignInResponse.serializer(), value) }
            .getOrElse { throw ConvexCallException.BadResponse(200) }
    }

    override suspend fun signOut(token: String) {
        call("auth:signOut", JsonObject(emptyMap()), token)
    }

    private suspend fun call(path: String, args: JsonElement, token: String? = null): JsonElement? =
        withContext(Dispatchers.IO) {
            val connection = endpoint.openConnection() as HttpURLConnection
            try {
                connection.requestMethod = "POST"
                connection.connectTimeout = TIMEOUT_MILLIS
                connection.readTimeout = TIMEOUT_MILLIS
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                token?.let { connection.setRequestProperty("Authorization", "Bearer $it") }
                val body = JsonObject(mapOf("path" to JsonPrimitive(path), "args" to args, "format" to JsonPrimitive("json")))
                connection.outputStream.use { it.write(body.toString().toByteArray()) }
                val status = connection.responseCode
                val text = (if (status in 200..299) connection.inputStream else connection.errorStream)
                    ?.bufferedReader()?.use { it.readText() }
                val reply = text?.let { runCatching { json.decodeFromString(Reply.serializer(), it) }.getOrNull() }
                    ?: throw ConvexCallException.BadResponse(status)
                if (reply.status != "success") throw ConvexCallException.Server(reply.errorMessage ?: "status $status")
                reply.value
            } finally {
                connection.disconnect()
            }
        }

    @Serializable
    private data class Reply(val status: String, val value: JsonElement? = null, val errorMessage: String? = null)

    private companion object {
        const val TIMEOUT_MILLIS = 15_000
        val json = Json { ignoreUnknownKeys = true; explicitNulls = false }
    }
}

package app.shelvr.kit.push

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

class PushHttpReply(val status: Int, val body: String?)

fun interface PushHttp {
    suspend fun post(url: URI, body: String, bearer: String?): PushHttpReply
}

class PushBadResponse(val status: Int) : IOException("Unexpected push response $status")

object UrlConnectionPushHttp : PushHttp {
    private const val TIMEOUT_MILLIS = 12_000

    override suspend fun post(url: URI, body: String, bearer: String?): PushHttpReply = withContext(Dispatchers.IO) {
        val connection = url.toURL().openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = TIMEOUT_MILLIS
            connection.readTimeout = TIMEOUT_MILLIS
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            bearer?.let { connection.setRequestProperty("Authorization", "Bearer $it") }
            connection.outputStream.use { it.write(body.toByteArray()) }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            PushHttpReply(status, stream?.bufferedReader()?.use { it.readText() })
        } finally {
            connection.disconnect()
        }
    }
}

@Serializable
data class ExpoPushRequest(
    val appId: String,
    val deviceToken: String,
    val deviceId: String,
    val type: String = "fcm",
    val projectId: String = EAS_PROJECT_ID,
    val development: Boolean = false,
) {
    companion object {
        const val EAS_PROJECT_ID = "c6c97aa7-6676-47a1-8ffc-9a1339c2bc19"
        val ENDPOINT: URI = URI("https://exp.host/--/api/v2/push/getExpoPushToken")

        fun of(appId: String, fcmToken: String, installation: String) =
            ExpoPushRequest(appId = appId, deviceToken = fcmToken, deviceId = installation.lowercase())
    }

    suspend fun exchange(http: PushHttp): String {
        val reply = http.post(ENDPOINT, json.encodeToString(serializer(), this), null)
        if (reply.status !in 200..299) throw PushBadResponse(reply.status)
        val token = reply.body?.let { runCatching { json.decodeFromString(ExpoReply.serializer(), it) }.getOrNull() }
            ?.data?.expoPushToken
        if (token.isNullOrEmpty()) throw PushBadResponse(reply.status)
        return token
    }

    @Serializable
    private data class ExpoReply(val data: Token? = null) {
        @Serializable
        data class Token(val expoPushToken: String? = null)
    }
}

class PushTransport(deployment: URI, private val http: PushHttp = UrlConnectionPushHttp) {
    private val endpoint = deployment.resolve("/api/mutation")

    suspend fun registerDevice(
        record: PushRegistrationRecord,
        fcmToken: String,
        installation: PushInstallation,
        locale: String,
        timezone: String,
        bearer: String,
    ) = call(
        "notifications:registerDevice",
        mapOf(
            "token" to record.token,
            "nativeToken" to fcmToken,
            "nativeKind" to "fcm",
            "installSecret" to installation.secret,
            "registrationId" to record.registrationId,
            "platform" to "android",
            "locale" to locale,
            "timezone" to timezone,
        ),
        bearer,
    )

    suspend fun unregisterInstallation(record: PushRegistrationRecord, installation: PushInstallation) = call(
        "notifications:unregisterInstallation",
        mapOf("token" to record.token, "installSecret" to installation.secret, "registrationId" to record.registrationId),
        null,
    )

    private suspend fun call(path: String, args: Map<String, String>, bearer: String?) {
        val body = JsonObject(
            mapOf(
                "path" to JsonPrimitive(path),
                "args" to JsonObject(args.mapValues { JsonPrimitive(it.value) }),
                "format" to JsonPrimitive("json"),
            ),
        )
        val reply = http.post(endpoint, body.toString(), bearer)
        val parsed = reply.body?.let { runCatching { json.decodeFromString(ConvexReply.serializer(), it) }.getOrNull() }
            ?: throw PushBadResponse(reply.status)
        if (parsed.status == "error" && parsed.errorData?.code == OWNED_ELSEWHERE) throw PushOwnedByAnotherAccount()
        if (reply.status !in 200..299 || parsed.status != "success") throw PushBadResponse(reply.status)
    }

    @Serializable
    private data class ConvexReply(val status: String, val errorData: Rejection? = null) {
        @Serializable
        data class Rejection(val code: String? = null)
    }

    private companion object {
        const val OWNED_ELSEWHERE = "notification_token_owned_by_another_account"
    }
}

private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

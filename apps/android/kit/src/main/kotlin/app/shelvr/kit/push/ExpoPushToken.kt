package app.shelvr.kit.push

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

const val EAS_PROJECT_ID = "c6c97aa7-6676-47a1-8ffc-9a1339c2bc19"

@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class ExpoPushRequest(
    val appId: String,
    val deviceToken: String,
    val deviceId: String,
    @EncodeDefault val type: String = "fcm",
    @EncodeDefault val development: Boolean = false,
    @EncodeDefault val projectId: String = EAS_PROJECT_ID,
) {
    override fun toString(): String = "ExpoPushRequest(appId=$appId, deviceToken=redacted, deviceId=redacted)"
}

fun interface ExpoPushTokenExchange {
    suspend fun exchange(request: ExpoPushRequest): String
}

class ExpoPushTokenException(message: String) : IOException(message)

class HttpExpoPushTokenExchange(
    private val endpoint: URI = URI("https://exp.host/--/api/v2/push/getExpoPushToken"),
) : ExpoPushTokenExchange {
    override suspend fun exchange(request: ExpoPushRequest): String = withContext(Dispatchers.IO) {
        val connection = endpoint.toURL().openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = TIMEOUT_MILLIS
            connection.readTimeout = TIMEOUT_MILLIS
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            connection.outputStream.use { it.write(json.encodeToString(ExpoPushRequest.serializer(), request).toByteArray()) }
            val status = connection.responseCode
            if (status !in 200..299) throw ExpoPushTokenException("Unexpected response $status")
            val text = connection.inputStream.bufferedReader().use { it.readText() }
            val token = runCatching { json.decodeFromString(Reply.serializer(), text).data.expoPushToken }.getOrNull()
            if (token.isNullOrBlank()) throw ExpoPushTokenException("No token in the reply")
            token
        } finally {
            connection.disconnect()
        }
    }

    @Serializable
    private data class Reply(val data: Token) {
        @Serializable
        data class Token(val expoPushToken: String)
    }

    private companion object {
        const val TIMEOUT_MILLIS = 15_000
        val json = Json { ignoreUnknownKeys = true }
    }
}

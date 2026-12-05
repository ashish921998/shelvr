package app.shelvr.kit.push

import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.net.URI
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test

class ExpoPushTokenTest {
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    private val received = mutableListOf<JsonObject>()
    private var reply = """{"data":{"expoPushToken":"ExponentPushToken[abc]"}}"""
    private var status = 200

    init {
        server.createContext("/--/api/v2/push/getExpoPushToken") { exchange ->
            received += Json.parseToJsonElement(exchange.requestBody.readBytes().decodeToString()).jsonObject
            val bytes = reply.toByteArray()
            exchange.sendResponseHeaders(status, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        server.start()
    }

    private val exchange =
        HttpExpoPushTokenExchange(URI("http://127.0.0.1:${server.address.port}/--/api/v2/push/getExpoPushToken"))
    private val request = ExpoPushRequest(appId = "app.shelvr.save.preview", deviceToken = "fcm-token", deviceId = "install-id")

    @After
    fun stop() = server.stop(0)

    @Test
    fun postsTheFieldsExpoNotificationsSendsForAnFcmToken() = runBlocking {
        assertEquals("ExponentPushToken[abc]", exchange.exchange(request))
        assertEquals(
            JsonObject(
                mapOf(
                    "appId" to JsonPrimitive("app.shelvr.save.preview"),
                    "deviceToken" to JsonPrimitive("fcm-token"),
                    "deviceId" to JsonPrimitive("install-id"),
                    "type" to JsonPrimitive("fcm"),
                    "development" to JsonPrimitive(false),
                    "projectId" to JsonPrimitive(EAS_PROJECT_ID),
                ),
            ),
            received.single(),
        )
    }

    @Test
    fun rejectsAnErrorStatus() {
        status = 400
        reply = """{"errors":[{"code":"VALIDATION_ERROR"}]}"""
        assertThrows(ExpoPushTokenException::class.java) { runBlocking { exchange.exchange(request) } }
    }

    @Test
    fun rejectsAReplyWithoutAToken() {
        reply = """{"data":{"expoPushToken":""}}"""
        assertThrows(ExpoPushTokenException::class.java) { runBlocking { exchange.exchange(request) } }
    }

    @Test
    fun keepsTheTokensOutOfToString() {
        assertFalse(request.toString().contains("fcm-token"))
        assertFalse(request.toString().contains("install-id"))
    }
}

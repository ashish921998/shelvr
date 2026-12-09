package app.shelvr.kit.push

import app.shelvr.kit.auth.MemoryStore
import java.io.IOException
import java.net.URI
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse

class RecordedCall(val url: URI, val body: JsonObject, val bearer: String?) {
    val path: String? get() = body["path"]?.jsonPrimitive?.content

    fun arg(name: String): String? = body["args"]?.jsonObject?.get(name)?.jsonPrimitive?.content
}

class FakeHttp(var offline: Boolean = false) : PushHttp {
    val calls = mutableListOf<RecordedCall>()
    var expoToken: (String) -> String = { "ExponentPushToken[$it]" }
    var registerReply: () -> PushHttpReply = { PushHttpReply(200, """{"status":"success","value":null}""") }
    var unregisterFails: (String) -> Boolean = { false }
    var registerGate: kotlinx.coroutines.CompletableDeferred<Unit>? = null

    val convexCalls: List<RecordedCall> get() = calls.filter { it.url.path == "/api/mutation" }

    override suspend fun post(url: URI, body: String, bearer: String?): PushHttpReply {
        val parsed = Json.parseToJsonElement(body).jsonObject
        val call = RecordedCall(url, parsed, bearer)
        calls += call
        if (offline) throw IOException("offline")
        if (url == ExpoPushRequest.ENDPOINT) {
            val token = parsed["deviceToken"]!!.jsonPrimitive.content
            return PushHttpReply(200, """{"data":{"expoPushToken":"${expoToken(token)}"}}""")
        }
        return when (call.path) {
            "notifications:registerDevice" -> {
                assertEquals("fcm", call.arg("nativeKind"))
                assertFalse(call.arg("nativeToken").isNullOrEmpty())
                registerGate?.await()
                registerReply()
            }
            "notifications:unregisterInstallation" ->
                if (unregisterFails(call.arg("token")!!)) throw IOException("offline")
                else PushHttpReply(200, """{"status":"success","value":null}""")
            else -> PushHttpReply(404, null)
        }
    }
}

val ownedElsewhere = PushHttpReply(
    560,
    """{"status":"error","errorMessage":"owned","errorData":{"code":"notification_token_owned_by_another_account"}}""",
)

class FakeDevice(var token: String = "fcm-1", var allowed: Boolean = true) : PushDevice {
    override val appId = "app.shelvr.save.preview"
    var silenced = 0
    var tokenGate: kotlinx.coroutines.CompletableDeferred<Unit>? = null

    override fun notificationsAllowed() = allowed

    override suspend fun fcmToken(): String {
        tokenGate?.await()
        return token
    }

    override fun silence() {
        silenced++
    }

    override fun locale() = "en"

    override fun timezone() = "Europe/Paris"
}

fun memoryStore() = PushTokenStore(MemoryStore())

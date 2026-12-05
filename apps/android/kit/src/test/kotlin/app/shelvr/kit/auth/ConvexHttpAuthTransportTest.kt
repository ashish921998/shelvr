package app.shelvr.kit.auth

import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.net.URI
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class ConvexHttpAuthTransportTest {
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    private val received = mutableListOf<Pair<String?, JsonObject>>()
    private var reply = """{"status":"success","value":null}"""
    private var status = 200

    init {
        server.createContext("/api/action") { exchange ->
            val body = exchange.requestBody.readBytes().decodeToString()
            received += exchange.requestHeaders.getFirst("Authorization") to Json.parseToJsonElement(body).jsonObject
            val bytes = reply.toByteArray()
            exchange.sendResponseHeaders(status, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        server.start()
    }

    private val transport = ConvexHttpAuthTransport(URI("http://127.0.0.1:${server.address.port}"))

    @After
    fun stop() = server.stop(0)

    @Test
    fun signInPostsTheConvexActionAndReadsTheTokens() = runBlocking {
        reply = """{"status":"success","value":{"tokens":{"token":"t","refreshToken":"r"}},"logLines":[]}"""
        val response = transport.signIn(SignInRequest(provider = "google", params = mapOf("code" to "c"), verifier = "v"))
        assertEquals(AuthTokens("t", "r"), response.tokens)
        val (authorization, body) = received.single()
        assertNull(authorization)
        assertEquals("auth:signIn", body["path"]!!.jsonPrimitive.content)
        assertEquals("json", body["format"]!!.jsonPrimitive.content)
        assertEquals(
            Json.parseToJsonElement("""{"provider":"google","params":{"code":"c"},"verifier":"v"}"""),
            body["args"],
        )
    }

    @Test
    fun aRefusedRefreshComesBackWithoutTokens() = runBlocking {
        reply = """{"status":"success","value":{"tokens":null}}"""
        assertNull(transport.signIn(SignInRequest(refreshToken = "r")).tokens)
        assertEquals(Json.parseToJsonElement("""{"refreshToken":"r"}"""), received.single().second["args"])
    }

    @Test
    fun signOutSendsTheBearerToken() = runBlocking {
        transport.signOut("t")
        assertEquals("Bearer t", received.single().first)
        assertEquals("auth:signOut", received.single().second["path"]!!.jsonPrimitive.content)
    }

    @Test
    fun aServerErrorThrows() {
        status = 500
        reply = """{"status":"error","errorMessage":"Server Error"}"""
        assertThrows(ConvexCallException.Server::class.java) {
            runBlocking { transport.signIn(SignInRequest(provider = "anonymous")) }
        }
    }

    @Test
    fun aGarbledReplyThrows() {
        status = 502
        reply = "<html>"
        assertThrows(ConvexCallException.BadResponse::class.java) {
            runBlocking { transport.signIn(SignInRequest(provider = "anonymous")) }
        }
    }

    @Test
    fun aSuccessWhoseValueIsNotASignInReplyThrows() {
        reply = """{"status":"success","value":{"tokens":"not an object"}}"""
        assertThrows(ConvexCallException.BadResponse::class.java) {
            runBlocking { transport.signIn(SignInRequest(provider = "anonymous")) }
        }
    }
}

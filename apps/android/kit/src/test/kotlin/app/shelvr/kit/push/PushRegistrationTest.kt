package app.shelvr.kit.push

import java.nio.file.Files
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class PushRegistrationTest {
    private val exchanged = mutableListOf<ExpoPushRequest>()
    private val registered = mutableListOf<DeviceRegistration>()
    private val unregistered = mutableListOf<String>()
    private val registrar = object : DeviceRegistrar {
        override suspend fun register(device: DeviceRegistration) {
            registered += device
        }

        override suspend fun unregister(token: String) {
            unregistered += token
        }
    }
    private val installation = PushInstallation(Files.createTempDirectory("push").toFile())
    private val registration = PushRegistration(
        appId = "app.shelvr.save.preview",
        installation = installation,
        exchange = { exchanged += it; "ExponentPushToken[${it.deviceToken}]" },
        registrar = registrar,
        locale = { "fr" },
        timezone = { "Europe/Paris" },
    )

    @Test
    fun exchangesTheFcmTokenAndRegistersTheExpoToken() = runBlocking {
        assertEquals("ExponentPushToken[one]", registration.register("user-a", "one"))
        assertEquals(ExpoPushRequest("app.shelvr.save.preview", "one", installation.id()), exchanged.single())
        assertEquals(DeviceRegistration("ExponentPushToken[one]", "fr", "Europe/Paris"), registered.single())
    }

    @Test
    fun registersAgainOnlyForANewTokenOrAccount() = runBlocking {
        registration.register("user-a", "one")
        registration.register("user-a", "one")
        registration.register("user-a", "two")
        registration.register("user-b", "two")
        assertEquals(listOf("one", "two", "two"), registered.map { it.token.removeSurrounding("ExponentPushToken[", "]") })
    }

    @Test
    fun registersAgainAfterForget() = runBlocking {
        registration.register("user-a", "one")
        registration.forget()
        registration.register("user-a", "one")
        assertEquals(2, registered.size)
    }

    @Test
    fun aFailedRegistrationIsRetriedNextTime() = runBlocking {
        var fail = true
        val flakyRegistrar = object : DeviceRegistrar {
            override suspend fun register(device: DeviceRegistration) {
                if (fail) error("offline")
                registered += device
            }

            override suspend fun unregister(token: String) = Unit
        }
        val flaky = PushRegistration("app", installation, { "ExponentPushToken[x]" }, flakyRegistrar, { "en" }, { "UTC" })
        runCatching { flaky.register("user-a", "one") }
        fail = false
        flaky.register("user-a", "one")
        assertEquals(1, registered.size)
    }

    @Test
    fun unregisterRevokesTheRegisteredTokenOnce() = runBlocking {
        registration.unregister()
        registration.register("user-a", "one")
        registration.unregister()
        registration.unregister()
        assertEquals(listOf("ExponentPushToken[one]"), unregistered)
    }

    @Test
    fun theNextAccountRegistersAfterUnregister() = runBlocking {
        registration.register("user-a", "one")
        registration.unregister()
        registration.register("user-b", "one")
        assertEquals(2, registered.size)
    }
}

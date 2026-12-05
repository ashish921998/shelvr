package app.shelvr.kit.push

import app.shelvr.kit.auth.MemoryStore
import java.io.File
import java.nio.file.Files
import java.util.UUID
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.fail
import org.junit.Test

class PushInstallationTest {
    private val dir: File = Files.createTempDirectory("push-installation").toFile()

    @Test
    fun keepsTheInstallationIdTheExpoBuildWrote() {
        File(dir, PushInstallation.EXPO_INSTALLATION_FILE).writeText("1B4E28BA-2FA1-11D2-883F-0016D3CCA427")
        val installation = PushInstallation.load(dir, MemoryStore(), memoryStore()) { fail("The Expo id must be reused"); UUID.randomUUID() }
        assertEquals("1b4e28ba-2fa1-11d2-883f-0016d3cca427", installation.id)
    }

    @Test
    fun movesTheLegacyExpoFileToTheCurrentName() {
        File(dir, PushInstallation.EXPO_LEGACY_INSTALLATION_FILE).writeText("1b4e28ba-2fa1-11d2-883f-0016d3cca427\n")
        val installation = PushInstallation.load(dir, MemoryStore(), memoryStore())
        assertEquals("1b4e28ba-2fa1-11d2-883f-0016d3cca427", installation.id)
        assertEquals(installation.id, File(dir, PushInstallation.EXPO_INSTALLATION_FILE).readText())
    }

    @Test
    fun aFreshInstallKeepsTheSameIdAndSecretAcrossLaunches() {
        val secrets = MemoryStore()
        File(dir, PushInstallation.EXPO_INSTALLATION_FILE).writeText("not a uuid")
        val first = PushInstallation.load(dir, secrets, memoryStore())
        val second = PushInstallation.load(dir, secrets, memoryStore())
        assertEquals(first.id, second.id)
        assertEquals(first.secret, second.secret)
        assertNotEquals(first.id, first.secret)
        assertFalse(first.toString().contains(first.secret))
    }

    @Test(expected = PushStorageUnavailable::class)
    fun refusesToRegisterWithASecretItCannotKeep() {
        PushInstallation.load(dir, MemoryStore(canWrite = false), memoryStore())
    }

    @Test
    fun anUnreadableSecretWithRegistrationsStillToRevokeIsKept() {
        val secrets = MemoryStore("original", canDecrypt = false)
        val registrations = memoryStore()
        registrations.write(listOf(PushRegistrationRecord("ExponentPushToken[a]", "generation")))
        assertThrows(PushStorageUnavailable::class.java) { PushInstallation.load(dir, secrets, registrations) }
        secrets.canDecrypt = true
        assertEquals("original", PushInstallation.load(dir, secrets, registrations).secret)
    }

    @Test
    fun anUnreadableSecretWithNothingToRevokeIsReplaced() {
        val installation = PushInstallation.load(dir, MemoryStore("original", canDecrypt = false), memoryStore())
        assertNotEquals("original", installation.secret)
    }
}

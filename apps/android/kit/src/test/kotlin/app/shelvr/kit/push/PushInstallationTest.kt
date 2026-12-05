package app.shelvr.kit.push

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class PushInstallationTest {
    private val dir: File = Files.createTempDirectory("push").toFile().also { it.deleteOnExit() }
    private val primary = File(dir, "expo_notifications_installation_uuid.txt")

    @Test
    fun reusesTheIdExpoNotificationsStored() {
        primary.writeText("0F8FAD5B-D9CB-469F-A165-70867728950E")
        assertEquals("0f8fad5b-d9cb-469f-a165-70867728950e", PushInstallation(dir).id())
    }

    @Test
    fun movesTheLegacyIdToTheFileExpoReadsFirst() {
        File(dir, "expo_installation_uuid.txt").writeText("7c9e6679-7425-40de-944b-e07fc1f90ae7")
        assertEquals("7c9e6679-7425-40de-944b-e07fc1f90ae7", PushInstallation(dir).id())
        assertEquals("7c9e6679-7425-40de-944b-e07fc1f90ae7", primary.readText())
    }

    @Test
    fun createsOneIdAndKeepsItAcrossInstances() {
        val first = PushInstallation(dir).id()
        assertEquals(first, PushInstallation(dir).id())
        assertEquals(first, primary.readText())
    }

    @Test
    fun replacesAnUnreadableId() {
        primary.writeText("not a uuid")
        assertNotEquals("not a uuid", PushInstallation(dir).id())
    }
}

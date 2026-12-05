package app.shelvr.kit.push

import java.io.File
import java.io.IOException
import java.util.UUID

class PushInstallation(private val noBackupDir: File) {
    private var cached: String? = null

    @Synchronized
    fun id(): String {
        cached?.let { return it }
        val primary = File(noBackupDir, PRIMARY)
        val found = read(primary) ?: read(File(noBackupDir, LEGACY))?.also { write(primary, it) }
        val id = found ?: UUID.randomUUID().toString().also { write(primary, it) }
        return id.lowercase().also { cached = it }
    }

    private fun read(file: File): String? =
        runCatching { UUID.fromString(file.bufferedReader().use { it.readLine() }).toString() }.getOrNull()

    private fun write(file: File, id: String) {
        try {
            noBackupDir.mkdirs()
            file.writeText(id)
        } catch (_: IOException) {
        }
    }

    private companion object {
        const val PRIMARY = "expo_notifications_installation_uuid.txt"
        const val LEGACY = "expo_installation_uuid.txt"
    }
}

package app.shelvr.kit.push

import app.shelvr.kit.auth.SecretStore
import java.io.File
import java.util.UUID

class PushInstallation(val id: String, val secret: String) {
    override fun toString(): String = "PushInstallation($id)"

    companion object {
        const val EXPO_INSTALLATION_FILE = "expo_notifications_installation_uuid.txt"
        const val EXPO_LEGACY_INSTALLATION_FILE = "expo_installation_uuid.txt"

        fun load(
            noBackupDir: File,
            secrets: SecretStore,
            registrations: PushTokenStore,
            newId: () -> UUID = UUID::randomUUID,
        ): PushInstallation {
            val current = File(noBackupDir, EXPO_INSTALLATION_FILE)
            val id = readId(current) ?: readId(File(noBackupDir, EXPO_LEGACY_INSTALLATION_FILE))?.also { current.writeText(it) }
                ?: newId().toString().also { current.writeText(it) }
            val stored = runCatching { secrets.readStrict() }.getOrElse {
                if (registrations.read().isNotEmpty()) throw PushStorageUnavailable()
                null
            }
            val secret = stored?.takeIf { it.isNotEmpty() }
                ?: UUID.randomUUID().toString().also { if (!secrets.write(it)) throw PushStorageUnavailable() }
            return PushInstallation(id.lowercase(), secret)
        }

        private fun readId(file: File): String? = runCatching {
            UUID.fromString(file.bufferedReader().use { it.readLine() }.trim()).toString()
        }.getOrNull()
    }
}

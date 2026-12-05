package app.shelvr.kit.platform.push

import app.shelvr.kit.auth.Jwt
import app.shelvr.kit.auth.SecretStore
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class PushRegistration(
    val token: String,
    val registrationId: String,
    val nativeDigest: String? = null,
    val proofPending: Boolean? = null,
)

class PushOwnershipException : Exception("The push token belongs to another account")

class PushLedgerStorageException : Exception("The push registrations could not be stored")

interface PushRegistrationStore {
    fun read(): List<PushRegistration>

    fun write(records: List<PushRegistration>)
}

class SecretPushRegistrationStore(private val store: SecretStore) : PushRegistrationStore {
    private val json = Json { ignoreUnknownKeys = true }

    override fun read(): List<PushRegistration> =
        store.read()?.let { json.decodeFromString<List<PushRegistration>>(it) } ?: emptyList()

    override fun write(records: List<PushRegistration>) {
        val value = if (records.isEmpty()) null else json.encodeToString(records)
        if (!store.write(value)) throw PushLedgerStorageException()
    }
}

class PushTokenLedger(private val store: PushRegistrationStore) {
    fun read(): List<PushRegistration> = store.read()

    fun verifiedDigests(registrationId: String): Set<String> {
        val records = store.read().filter { it.registrationId == registrationId }
        val pending = records.filter { it.proofPending == true }.mapNotNull { it.nativeDigest }.toSet()
        return records.mapNotNull { it.nativeDigest }.toSet() - pending
    }

    suspend fun registerFresh(
        token: String,
        nativeToken: String,
        registrationId: String,
        register: suspend (PushRegistration) -> Unit,
        unregister: suspend (PushRegistration) -> Unit,
    ) {
        val digest = digest(nativeToken)
        val record = PushRegistration(token, registrationId, digest, proofPending = true)
        val records = store.read()
        val previous = records.firstOrNull { it.token == token && it.registrationId == registrationId }
        val other = records.filter { it.token != token || it.registrationId != registrationId }
        store.write(other + record)
        try {
            register(record)
        } catch (refused: PushOwnershipException) {
            runCatching {
                store.write(
                    (other + record).map {
                        if (it.registrationId == registrationId && it.nativeDigest == digest) PushRegistration(it.token, it.registrationId) else it
                    },
                )
            }
            throw refused
        } catch (error: Exception) {
            if (previous != null && previous.proofPending != true && previous.nativeDigest == digest) store.write(other + previous)
            throw error
        }
        for (old in other) unregister(old)
        store.write(listOf(PushRegistration(token, registrationId, digest)))
    }

    suspend fun retireStale(keeping: String?, suspend: () -> Unit, unregister: suspend (PushRegistration) -> Unit) {
        val records = try {
            store.read().toMutableList()
        } catch (error: Exception) {
            suspend()
            throw error
        }
        val stale = records.filter { it.registrationId != keeping }
        if (stale.isEmpty()) return
        suspend()
        for (record in stale) {
            unregister(record)
            records.remove(record)
            store.write(records.toList())
        }
    }

    companion object {
        fun digest(nativeToken: String): String =
            Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(nativeToken.toByteArray()))

        fun registrationId(bearer: String, installSecret: String): String {
            val subject = Jwt.claims(bearer)?.sub?.takeIf(String::isNotEmpty)
                ?: throw IllegalStateException("The session has no subject")
            val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(installSecret.toByteArray(), "HmacSHA256")) }
            val bytes = mac.doFinal(subject.toByteArray()).copyOf(16)
            bytes[6] = ((bytes[6].toInt() and 0x0f) or 0x80).toByte()
            bytes[8] = ((bytes[8].toInt() and 0x3f) or 0x80).toByte()
            val buffer = ByteBuffer.wrap(bytes)
            return UUID(buffer.long, buffer.long).toString().uppercase()
        }
    }
}

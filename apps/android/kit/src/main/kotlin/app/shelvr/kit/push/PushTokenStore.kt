package app.shelvr.kit.push

import app.shelvr.kit.auth.AuthSessionException
import app.shelvr.kit.auth.Jwt
import app.shelvr.kit.auth.SecretStore
import java.io.IOException
import java.nio.ByteBuffer
import java.util.UUID
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

@Serializable
data class PushRegistrationRecord(
    val token: String,
    val registrationId: String,
    val nativeDigest: String? = null,
    val proofPending: Boolean? = null,
)

class PushOwnedByAnotherAccount : Exception("This device is registered to another account")

class PushStorageUnavailable : IOException("The push registrations could not be stored")

class PushTokenStore(private val store: SecretStore) {
    fun read(): List<PushRegistrationRecord> {
        val stored = store.read() ?: return emptyList()
        return runCatching { json.decodeFromString(serializer, stored) }.getOrElse { throw PushStorageUnavailable() }
    }

    fun write(records: List<PushRegistrationRecord>) {
        val ok = store.write(if (records.isEmpty()) null else json.encodeToString(serializer, records))
        if (!ok) throw PushStorageUnavailable()
    }

    fun confirmedDigests(registration: String): Set<String> {
        val records = read().filter { it.registrationId == registration }
        val pending = records.filter { it.proofPending == true }.mapNotNull { it.nativeDigest }.toSet()
        return records.mapNotNull { it.nativeDigest }.toSet() - pending
    }

    suspend fun registerFresh(
        fresh: String,
        native: String,
        generation: String,
        register: suspend (PushRegistrationRecord) -> Unit,
        unregister: suspend (PushRegistrationRecord) -> Unit,
    ) {
        val digest = PushDeliveryState.digest(native)
        val record = PushRegistrationRecord(fresh, generation, digest, proofPending = true)
        val records = read()
        val previous = records.firstOrNull { it.token == fresh && it.registrationId == generation }
        val other = records.filter { it.token != fresh || it.registrationId != generation }
        write(other + record)
        try {
            register(record)
        } catch (refused: PushOwnedByAnotherAccount) {
            val invalidated = (other + record).map {
                if (it.registrationId == generation && it.nativeDigest == digest) PushRegistrationRecord(it.token, it.registrationId) else it
            }
            runCatching { write(invalidated) }
            throw refused
        } catch (error: Exception) {
            if (previous != null && previous.proofPending != true && previous.nativeDigest == digest) write(other + previous)
            throw error
        }
        for (old in other) unregister(old)
        write(listOf(PushRegistrationRecord(fresh, generation, digest)))
    }

    suspend fun retireStale(
        keeping: String?,
        suspend: () -> Unit,
        unregister: suspend (PushRegistrationRecord) -> Unit,
    ) {
        val records = try {
            read().toMutableList()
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
            write(records)
        }
    }

    companion object {
        private val json = Json { ignoreUnknownKeys = true }
        private val serializer = ListSerializer(PushRegistrationRecord.serializer())

        fun registrationId(bearer: String, installSecret: String): String {
            val subject = Jwt.claims(bearer)?.sub?.takeIf { it.isNotEmpty() } ?: throw AuthSessionException.NotSignedIn()
            val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(installSecret.toByteArray(), "HmacSHA256")) }
            val bytes = mac.doFinal(subject.toByteArray()).copyOf(16)
            bytes[6] = ((bytes[6].toInt() and 0x0f) or 0x80).toByte()
            bytes[8] = ((bytes[8].toInt() and 0x3f) or 0x80).toByte()
            val buffer = ByteBuffer.wrap(bytes)
            return UUID(buffer.long, buffer.long).toString().uppercase()
        }
    }
}

object PushRetry {
    suspend fun <T> run(
        current: () -> Boolean,
        sleep: suspend (Int) -> Unit,
        attempt: suspend () -> T,
    ): T {
        var wait = 2
        while (current()) {
            try {
                return attempt()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refused: PushOwnedByAnotherAccount) {
                throw refused
            } catch (_: Exception) {
                currentCoroutineContext().ensureActive()
                if (!current()) break
                sleep(wait)
                wait = minOf(60, wait * 2)
            }
        }
        throw CancellationException("The push session changed")
    }
}

internal suspend fun waitSeconds(seconds: Int) = delay(seconds * 1_000L)

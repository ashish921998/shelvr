package app.shelvr.kit.onboarding

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class OnboardingHandoff(val cities: List<String>, val url: String?, val operation: String, val space: String? = null) {
    fun remaining(afterStamps: Boolean): OnboardingHandoff? {
        val next = if (afterStamps) copy(cities = emptyList()) else copy(url = null)
        return next.takeUnless { it.cities.isEmpty() && it.url == null }
    }

    fun encode(): String = JSON.encodeToString(serializer(), this)

    companion object {
        private val JSON = Json {
            encodeDefaults = true
            ignoreUnknownKeys = true
        }

        fun canSave(pro: Boolean, freeOpen: Boolean, remaining: Int): Boolean = pro || (freeOpen && remaining > 0)

        fun decode(text: String?): OnboardingHandoff? =
            text?.let { runCatching { JSON.decodeFromString(serializer(), it) }.getOrNull() }
    }
}

class OnboardingCompletion {
    private var finished = false

    fun commit(account: String, currentAccount: String?, save: () -> Unit): String? {
        if (finished || currentAccount != account) return null
        save()
        finished = true
        return account
    }
}

object OnboardingStampReplay {
    enum class Scope { ACTIVE, SUSPENDED, ENDED }

    data class Claim(val account: String, val picked: Int, val stamped: Double)

    suspend fun run(
        account: String,
        scope: () -> Scope,
        pending: suspend () -> OnboardingHandoff?,
        claim: suspend (List<String>) -> Double,
        store: suspend (OnboardingHandoff?) -> Unit,
        record: (Claim) -> Unit,
        pause: suspend (Int) -> Unit = { delay(it * 1_000L) },
    ) {
        var wait = 2
        var receipt: Pair<String, Claim>? = null
        while (currentCoroutineContext().isActive && scope() != Scope.ENDED) {
            val entry = pending()?.takeIf { it.cities.isNotEmpty() } ?: return
            if (receipt != null && receipt.first != entry.operation) return
            if (scope() == Scope.ACTIVE) {
                try {
                    val held = receipt ?: (entry.operation to Claim(account, entry.cities.size, claim(entry.cities))).also { receipt = it }
                    currentCoroutineContext().ensureActive()
                    if (scope() == Scope.ACTIVE) {
                        val latest = pending()?.takeIf { it.operation == held.first } ?: return
                        store(latest.remaining(afterStamps = true))
                        record(held.second)
                        return
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                }
            }
            if (!currentCoroutineContext().isActive || scope() == Scope.ENDED) return
            try {
                pause(wait)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                return
            }
            wait = minOf(60, wait * 2)
        }
    }
}

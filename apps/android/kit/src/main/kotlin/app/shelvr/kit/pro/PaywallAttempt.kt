package app.shelvr.kit.pro

import java.time.Duration
import java.time.Instant
import java.util.UUID
import kotlin.math.roundToLong

class PaywallAttempt(val placement: String, id: UUID = UUID.randomUUID(), now: Instant = Instant.now()) {
    enum class TrialEligibility(val raw: String) {
        ELIGIBLE("eligible"), INELIGIBLE("ineligible"), NO_INTRO("no_intro"), UNKNOWN("unknown");

        companion object {
            fun folding(statuses: List<TrialEligibility?>): TrialEligibility = when {
                statuses.isEmpty() -> UNKNOWN
                ELIGIBLE in statuses -> ELIGIBLE
                statuses.all { it == NO_INTRO } -> NO_INTRO
                INELIGIBLE in statuses -> INELIGIBLE
                else -> UNKNOWN
            }
        }
    }

    enum class Outcome(val event: String) {
        CANCELLED("paywall_cancelled"), PURCHASED("paywall_purchase_completed"), RESTORED("paywall_restored")
    }

    val id: String = id.toString().lowercase()
    val requestedAt: Instant = now
    var presentedAt: Instant? = null
        private set
    private val context = linkedMapOf<String, Any>()
    private var settled = false

    val requested: Map<String, Any> get() = mapOf("placement" to placement, "paywall_attempt_id" to id)

    fun failed(reason: String, now: Instant = Instant.now()): Map<String, Any>? {
        if (presentedAt != null || settled) return null
        settled = true
        return requested + mapOf("reason" to reason, "duration_ms" to milliseconds(Duration.between(requestedAt, now)))
    }

    fun present(offeringId: String?, trialEligible: TrialEligibility?, now: Instant = Instant.now()): Map<String, Any>? {
        if (presentedAt != null || settled) return null
        presentedAt = now
        offeringId?.let { context["offering_id"] = it }
        trialEligible?.let { context["trial_eligible"] = it.raw }
        return requested + context
    }

    fun finish(outcome: Outcome, productId: String? = null, now: Instant = Instant.now()): List<Pair<String, Map<String, Any>>> {
        val shownAt = presentedAt ?: return emptyList()
        if (settled) return emptyList()
        settled = true
        val shown = requested + context + ("duration_ms" to milliseconds(Duration.between(shownAt, now)))
        val result = if (outcome != Outcome.CANCELLED && productId != null) shown + ("product_id" to productId) else shown
        return listOf("paywall_shown" to shown, outcome.event to result)
    }

    companion object {
        internal fun milliseconds(interval: Duration): Long = maxOf(0L, (interval.toNanos() / 1_000_000.0).roundToLong())
    }
}

class PaywallFunnel {
    enum class Source(val raw: String) { PURCHASE("purchase"), RESTORE("restore") }

    private data class Pending(val source: Source, val at: Instant)
    private data class Blocked(val placement: String, val at: Instant, var purchased: Boolean)

    private var pending: Pending? = null
    private var active: String? = null
    private var account: String? = null
    private var blocked: Blocked? = null

    @Synchronized
    fun recordAccess(source: Source, unlessActive: Boolean = false, now: Instant = Instant.now()): Map<String, Any>? {
        if (unlessActive && active != null) return null
        blocked?.purchased = true
        active?.let { return activation(it, source, Duration.ZERO) }
        pending = Pending(source, now)
        return null
    }

    @Synchronized
    fun observe(account: String?, status: String?, now: Instant = Instant.now()): Map<String, Any>? {
        val previous = this.account
        if (previous != null && previous != account) { pending = null; blocked = null; active = null }
        this.account = account
        active = status?.takeIf { it in ACTIVE }
        val current = active ?: return null
        val access = pending ?: return null
        pending = null
        return activation(current, access.source, Duration.between(access.at, now))
    }

    @Synchronized
    fun reset() { pending = null; blocked = null; active = null; account = null }

    @Synchronized
    fun block(placement: String, now: Instant = Instant.now()) { blocked = Blocked(placement, now, false) }

    @Synchronized
    fun resume(placement: String, now: Instant = Instant.now()): Map<String, Any>? {
        val entry = blocked?.takeIf { it.placement == placement } ?: return null
        blocked = null
        val delay = Duration.between(entry.at, now)
        if (delay > RESUME_WINDOW) return null
        if (!entry.purchased && active == null) return null
        return mapOf("placement" to placement, "delay_ms" to PaywallAttempt.milliseconds(delay), "purchased_since_block" to entry.purchased)
    }

    private fun activation(status: String, source: Source, delay: Duration): Map<String, Any> =
        mapOf("status" to status, "source" to source.raw, "delay_ms" to PaywallAttempt.milliseconds(delay))

    private companion object {
        val ACTIVE = setOf("trialing", "pro", "lifetime")
        val RESUME_WINDOW: Duration = Duration.ofMinutes(30)
    }
}

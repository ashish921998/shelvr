package app.shelvr.kit.invite

import app.shelvr.kit.city.WholeNumber
import kotlinx.serialization.Serializable

@Serializable
data class InviteState(
    val code: String?,
    val redeemUntil: Double?,
    @Serializable(with = WholeNumber::class) val pendingFriends: Int,
    @Serializable(with = WholeNumber::class) val yearlyCap: Int,
    val claimsCountUntil: List<Double>,
) {
    fun claimed(nowMillis: Long): Int = minOf(claimsCountUntil.count { it > nowMillis }, yearlyCap)

    fun slots(nowMillis: Long): List<InviteSlot> {
        val claimed = claimed(nowMillis)
        val waiting = minOf(pendingFriends, yearlyCap - claimed)
        return List(claimed) { InviteSlot.CLAIMED } + List(waiting) { InviteSlot.WAITING } + List(yearlyCap - claimed - waiting) { InviteSlot.OPEN }
    }

    fun millisUntilNextClaimLapses(nowMillis: Long): Long? =
        claimsCountUntil.filter { it > nowMillis }.minOrNull()?.let { kotlin.math.ceil(it - nowMillis).toLong() }

    fun canRedeem(nowMillis: Long): Boolean = redeemUntil != null && nowMillis < redeemUntil

    fun millisUntilRedeemCloses(nowMillis: Long): Long? =
        if (canRedeem(nowMillis)) kotlin.math.ceil(redeemUntil!! - nowMillis).toLong() else null
}

enum class InviteSlot { CLAIMED, WAITING, OPEN }

@Serializable
data class RedeemResponse(val status: String)

enum class RedeemOutcome(val status: String) {
    APPLIED("applied"),
    NOT_FOUND("not_found"),
    OWN_CODE("own_code"),
    ALREADY_REDEEMED("already_redeemed"),
    TOO_LATE("too_late"),
    TRY_LATER("try_later"),
    UNAVAILABLE("unavailable"),
    ;

    companion object {
        fun of(status: String): RedeemOutcome = entries.firstOrNull { it.status == status } ?: UNAVAILABLE
    }
}

sealed interface RedeemAttempt {
    data object Idle : RedeemAttempt

    data object Sending : RedeemAttempt

    data class Settled(val outcome: RedeemOutcome) : RedeemAttempt

    data object Failed : RedeemAttempt

    val isApplied: Boolean get() = this == Settled(RedeemOutcome.APPLIED)

    val canSubmit: Boolean get() = this == Idle || this == Failed || this is Settled && !isApplied

    val saved: String
        get() = when (this) {
            Idle, Sending -> IDLE
            Failed -> FAILED
            is Settled -> outcome.status
        }

    companion object {
        private const val IDLE = "idle"
        private const val FAILED = "failed"

        fun restore(saved: String): RedeemAttempt = when (saved) {
            IDLE -> Idle
            FAILED -> Failed
            else -> Settled(RedeemOutcome.of(saved))
        }
    }
}

object FriendInvite {
    private const val LINK = "https://tryshelvr.app/invite/"

    fun link(code: String): String = LINK + code
}

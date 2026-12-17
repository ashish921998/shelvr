package app.shelvr.kit.invite

import kotlinx.serialization.Serializable

@Serializable
data class InviteState(
    val code: String? = null,
    val redeemUntil: Double? = null,
    val earnedMonths: Double = 0.0,
    val pendingFriends: Double = 0.0,
) {
    val earned: Int get() = earnedMonths.toInt()
    val waiting: Int get() = pendingFriends.toInt()

    fun canRedeem(nowMillis: Long): Boolean = redeemUntil != null && nowMillis < redeemUntil
}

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
        fun of(status: String): RedeemOutcome? = entries.firstOrNull { it.status == status }
    }
}

object FriendInvite {
    private const val LINK = "https://tryshelvr.app/invite/"

    fun link(code: String): String = LINK + code
}

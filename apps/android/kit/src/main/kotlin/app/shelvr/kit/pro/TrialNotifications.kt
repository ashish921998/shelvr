package app.shelvr.kit.pro

import java.time.Duration
import java.time.Instant
import java.time.ZoneId

data class TrialNotification(val kind: Kind, val date: Instant) {
    enum class Kind(val id: String, val route: String) {
        ENDING("shelvr.trial-ending", "/profile"),
        LAST_DAY("shelvr.trial-last-day", "/profile"),
        DAY_ONE("shelvr.trial-day-1", "/add"),
        DAY_THREE("shelvr.trial-day-3", "/"),
        ;

        val analyticsKind: String get() = if (route == "/profile") "trial_reminder" else "trial_nudge"
    }

    enum class Stored { KEEP, CLEAR, POST, RESCHEDULE }

    data class ObserverSession(val generation: Long, val account: String?) {
        fun canContinue(generation: Long, account: String?): Boolean =
            this.account != null && this.generation == generation && (account == null || account == this.account)
    }

    companion object {
        fun onAlarm(signedIn: String?, storedOwner: String?, alarmOwner: String?, stored: Boolean): Stored = when {
            storedOwner == null -> Stored.KEEP
            storedOwner != signedIn -> Stored.CLEAR
            alarmOwner == signedIn && stored -> Stored.POST
            else -> Stored.KEEP
        }

        fun onRestart(signedIn: String?, storedOwner: String?): Stored = when {
            storedOwner == null -> Stored.KEEP
            storedOwner != signedIn -> Stored.CLEAR
            else -> Stored.RESCHEDULE
        }

        fun shouldArmPrimer(previousAccount: String?, previousStatus: String?, account: String, status: String?): Boolean =
            status == "trialing" && (previousAccount != account || previousStatus != "trialing")

        fun schedule(expiration: Instant, now: Instant, nudges: Boolean?, zone: ZoneId = ZoneId.systemDefault()): List<TrialNotification> {
            val notices = mutableListOf<TrialNotification>()
            TrialDates.reminder(expiration, now, zone)?.let { notices += TrialNotification(Kind.ENDING, it) }
            val end = expiration.atZone(zone)
            val previousDay = end.minusDays(1).toLocalDate()
            var last = expiration.minusSeconds(25 * 3600L).atZone(zone)
            val hour = last.hour
            if (last.toLocalDate() == previousDay && !(hour < 10 && end.hour < 11)) {
                if (hour >= 19) last = last.atHour(19)
                if (later(now, last.toInstant())) notices += TrialNotification(Kind.LAST_DAY, last.toInstant())
            }
            if (notices.isEmpty() || nudges != true) return notices
            val start = expiration.minusSeconds(7 * 86_400L).atZone(zone)
            for ((day, kind) in listOf(1 to Kind.DAY_ONE, 3 to Kind.DAY_THREE)) {
                var at = start.plusDays(day.toLong())
                val h = at.hour
                if (h < 10 || h >= 19) at = at.atHour(minOf(19, maxOf(10, h)))
                if (later(now, at.toInstant())) notices += TrialNotification(kind, at.toInstant())
            }
            return notices
        }

        private fun later(now: Instant, at: Instant) = Duration.between(now, at).seconds > 60
    }
}

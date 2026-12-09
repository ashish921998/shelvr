package app.shelvr.kit.pro

import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime

enum class TrialUnit { DAY, WEEK, MONTH, YEAR }

data class TrialDates(val start: Instant, val end: Instant, val reminder: Instant?) {
    companion object {
        fun of(start: Instant, unit: TrialUnit, count: Int, zone: ZoneId = ZoneId.systemDefault()): TrialDates? {
            if (count <= 0) return null
            val end = when (unit) {
                TrialUnit.DAY -> start.plusSeconds(count * 86_400L)
                TrialUnit.WEEK -> start.plusSeconds(count * 7 * 86_400L)
                TrialUnit.MONTH -> start.atZone(zone).plusMonths(count.toLong()).toInstant()
                TrialUnit.YEAR -> start.atZone(zone).plusYears(count.toLong()).toInstant()
            }
            return TrialDates(start, end, reminder(end, start, zone))
        }

        fun reminder(before: Instant, now: Instant, zone: ZoneId = ZoneId.systemDefault()): Instant? {
            var fire = before.minusSeconds(2 * 86_400L)
            val local = fire.atZone(zone)
            val hour = local.hour
            if (hour < 9 || hour >= 20) {
                fire = local.atHour(20).minusDays(if (hour < 9) 1 else 0).toInstant()
            }
            return if (Duration.between(now, fire).seconds > 60) fire else null
        }
    }
}

internal fun ZonedDateTime.atHour(hour: Int): ZonedDateTime = withHour(hour).withMinute(0).withSecond(0).withNano(0)

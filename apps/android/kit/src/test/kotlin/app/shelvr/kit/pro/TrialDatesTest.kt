package app.shelvr.kit.pro

import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TrialDatesTest {
    private val utc: ZoneId = ZoneOffset.UTC

    @Test
    fun trialDatesClampMonthEndsAndAvoidNighttimeReminders() {
        val start = ZonedDateTime.of(2024, 1, 31, 6, 0, 0, 0, utc).toInstant()
        val trial = requireNotNull(TrialDates.of(start, TrialUnit.MONTH, 1, utc))
        assertEquals(29, trial.end.atZone(utc).dayOfMonth)
        val reminder = requireNotNull(trial.reminder).atZone(utc)
        assertEquals(26, reminder.dayOfMonth)
        assertEquals(20, reminder.hour)
        assertNull(TrialDates.reminder(trial.end, reminder.toInstant(), utc))
    }

    @Test
    fun dayAndWeekTrialsAddElapsedTimeAndRefuseEmptyPeriods() {
        val start = Instant.parse("2026-03-07T12:00:00Z")
        assertEquals(Instant.parse("2026-03-14T12:00:00Z"), TrialDates.of(start, TrialUnit.WEEK, 1, utc)?.end)
        assertEquals(Instant.parse("2026-03-10T12:00:00Z"), TrialDates.of(start, TrialUnit.DAY, 3, utc)?.end)
        assertNull(TrialDates.of(start, TrialUnit.DAY, 0, utc))
    }

    @Test
    fun eveningRemindersMoveToEightTheSameDay() {
        val end = Instant.parse("2026-03-10T22:30:00Z")
        assertEquals(Instant.parse("2026-03-08T20:00:00Z"), TrialDates.reminder(end, Instant.parse("2026-03-01T00:00:00Z"), utc))
    }

    @Test
    fun aReminderLessThanAMinuteAwayIsDropped() {
        val end = Instant.parse("2026-03-10T12:00:00Z")
        assertNull(TrialDates.reminder(end, Instant.parse("2026-03-08T11:59:30Z"), utc))
    }
}

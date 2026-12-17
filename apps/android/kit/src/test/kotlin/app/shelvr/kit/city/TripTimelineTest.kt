package app.shelvr.kit.city

import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TripTimelineTest {
    private fun trip(vararg stops: String, stay: String = "", starts: String = ""): CityTrip =
        decode("""{"city":"Paris",$stay$starts"days":[[${stops.joinToString(",")}]],"unplanned":[]}""")

    private val cafe = """{"_id":"cafe","name":"Cafe","lat":48.8600,"lng":2.3400,"category":"Cafe"}"""
    private val museum = """{"_id":"museum","name":"Museum","lat":48.8610,"lng":2.3410,"category":"Museum"}"""
    private val lunch = """{"_id":"lunch","name":"Bistro","lat":48.8615,"lng":2.3415,"slot":"lunch"}"""
    private val dinner = """{"_id":"dinner","name":"Dinner","lat":48.8620,"lng":2.3420,"category":"Restaurant","slot":"dinner"}"""
    private val versailles = """{"_id":"versailles","name":"Versailles","lat":48.8049,"lng":2.1204,"category":"Castle"}"""
    private val show = """{"_id":"show","name":"Show","lat":48.8625,"lng":2.3425,"time":"16:00"}"""

    @Test
    fun aDayRunsFromItsStartThroughEachStop() {
        val day = trip(cafe, museum).timeline(1)
        assertEquals(9 * 60, day.start)
        assertEquals(listOf(45, 120), day.stops.map { it.minutes })
        assertEquals(9 * 60, day.stops[0].start)
        assertNull(day.stops[0].leg)
        val walk = checkNotNull(day.stops[1].leg)
        assertEquals(TripTravelMode.WALK, walk.mode)
        assertEquals(9 * 60 + 45 + walk.minutes, day.stops[1].start)
        assertEquals(0, day.lateCount)
    }

    @Test
    fun aSavedStartAndLengthWin() {
        val set = """{"_id":"cafe","name":"Cafe","lat":48.86,"lng":2.34,"category":"Cafe","minutes":20}"""
        val day = trip(set, starts = """"dayStarts":["07:30"],""").timeline(1)
        assertEquals(7 * 60 + 30, day.start)
        assertEquals(7 * 60 + 30, day.stops[0].start)
        assertEquals(20, day.stops[0].minutes)
        assertEquals(9 * 60, trip(set, starts = """"dayStarts":[null],""").timeline(1).start)
    }

    @Test
    fun mealsAndSetTimesWaitForTheirHour() {
        val day = trip(cafe, lunch, show, dinner).timeline(1)
        assertEquals(listOf(9 * 60, 12 * 60, 16 * 60, 19 * 60), day.stops.map { it.start })
        assertEquals(75, day.stops[1].minutes)
        assertEquals(0, day.stops[0].wait)
        assertEquals(12 * 60 - day.stops[0].end - (day.stops[1].leg?.minutes ?: 0), day.stops[1].wait)
        assertTrue(day.stops[1].wait >= TripTimeline.SHOWN_WAIT)
    }

    @Test
    fun aSetTimeTheDayReachesLateIsMarked() {
        val long = """{"_id":"museum","name":"Museum","lat":48.86,"lng":2.34,"category":"Museum","minutes":120}"""
        val early = """{"_id":"tour","name":"Tour","lat":48.8605,"lng":2.3405,"time":"10:30"}"""
        val day = trip(long, early).timeline(1)
        assertTrue(day.stops[1].missed)
        assertTrue(day.stops[1].warns)
        assertTrue(day.stops[1].start > 10 * 60 + 30)
        assertEquals(0, day.stops[1].wait)
        assertFalse(day.stops[0].missed)
        assertFalse(trip(cafe, show).timeline(1).stops[1].missed)
    }

    @Test
    fun aSetTimeAfterMidnightBelongsToTheSameNight() {
        val bar = """{"_id":"bar","name":"Bar","lat":48.86,"lng":2.34,"category":"Nightlife","time":"00:15"}"""
        val stop = trip(bar, starts = """"dayStarts":["21:00"],""").timeline(1).stops[0]
        assertEquals(24 * 60 + 15, stop.start)
        assertFalse(stop.missed)
        assertFalse(stop.late)
    }

    @Test
    fun anEarlyMorningBookingStaysOnItsOwnDay() {
        val tour = """{"_id":"tour","name":"Tour","lat":48.86,"lng":2.34,"time":"05:30"}"""
        val stop = trip(tour, starts = """"dayStarts":["06:00"],""").timeline(1).stops[0]
        assertEquals(6 * 60, stop.start)
        assertTrue(stop.missed)
        assertEquals(0, stop.wait)
    }

    @Test
    fun farStopsDriveAndTheStayStartsTheDay() {
        val hotel = """"stay":{"name":"Hotel","lat":48.8600,"lng":2.3400},"""
        val day = trip(versailles, cafe, stay = hotel).timeline(1)
        val out = checkNotNull(day.stops[0].leg)
        assertEquals(TripTravelMode.DRIVE, out.mode)
        assertTrue(out.km > 20)
        assertEquals(9 * 60 + out.minutes, day.stops[0].start)
        assertTrue(day.km > 40)
        assertNull(trip(cafe, stay = hotel).timeline(1).stops[0].leg)
        assertNull(trip(cafe, stay = """"stay":{"name":"Hotel"},""").stayPoint)
    }

    @Test
    fun aDayThatRunsPastLateEveningIsFlaggedNotWrapped() {
        val long = (0 until 9).map { """{"_id":"m$it","name":"M","lat":48.86,"lng":2.34,"category":"AmusementPark"}""" }
        val day = trip(*long.toTypedArray(), starts = """"dayStarts":["09:00"],""").timeline(1)
        assertTrue(day.lateCount > 0)
        assertFalse(day.stops.first().late)
        assertTrue(day.stops.last().warns)
        assertEquals("01:05", TripTimeline.text(25 * 60 + 5))
        val bar = """{"_id":"bar","name":"Bar","lat":48.86,"lng":2.34,"category":"Nightlife"}"""
        assertEquals(0, trip(bar, starts = """"dayStarts":["23:30"],""").timeline(1).lateCount)
    }

    @Test
    fun clockTextIsStrict() {
        assertEquals(8 * 60 + 5, TripTimeline.clock("08:05"))
        assertNull(TripTimeline.clock("8:05"))
        assertNull(TripTimeline.clock("24:00"))
        assertNull(TripTimeline.clock(null))
    }

    @Test
    fun anUnplannedOrMissingDayHasNoStops() {
        val trip = trip(cafe)
        assertEquals(emptyList<CityTrip.Stop>(), trip.stops(0))
        assertEquals(emptyList<CityTrip.Stop>(), trip.stops(2))
        assertEquals(emptyList<TripTimelineStop>(), trip.timeline(2).stops)
    }

    @Test
    fun aSavedStopLoadsItsOwnSaveAndOthersFallBackToTheirCategory() {
        val saved = decode<CityTrip.Stop>("""{"_id":"s","name":"Pizza Bar","lat":48.86,"lng":2.34,"itemId":"item1"}""")
        val stop = decode<CityTrip.Stop>(cafe)
        assertNull(saved.mapPlace("France").city)
        assertEquals("Paris", stop.mapPlace("Paris").city)
        assertEquals("☕", stop.emoji)
        assertEquals("🍕", saved.emoji)
        assertNull(decode<CityTrip.Stop>("""{"_id":"x","name":"Somewhere","lat":0,"lng":0}""").emoji)
    }

    private fun timeRange(stop: String, starts: String, clock: TripClock): String =
        trip(stop, starts = """"dayStarts":["$starts"],""").timeline(1).stops[0].timeRange(clock)
            .replace('\u202F', ' ').replace('\u00A0', ' ')

    private val twentyFour = TripClock("HH:mm", Locale.UK)
    private val twelve = TripClock("h:mm a", Locale.US)

    @Test
    fun aStopShowsItsStartAndEndInTheChosenClock() {
        val museum = """{"_id":"museum","name":"Museum","lat":48.86,"lng":2.34,"category":"Museum","minutes":90}"""
        assertEquals("09:00 – 10:30", timeRange(museum, "09:00", twentyFour))
        assertEquals("9:00 – 10:30 AM", timeRange(museum, "09:00", twelve))
        assertEquals("11:30 AM – 1:00 PM", timeRange(museum, "11:30", twelve))
    }

    @Test
    fun aStopPastMidnightKeepsItsEndTime() {
        val bar = """{"_id":"bar","name":"Bar","lat":48.86,"lng":2.34,"category":"Nightlife","minutes":60}"""
        assertEquals("23:30 – 00:30", timeRange(bar, "23:30", twentyFour))
        assertEquals("11:30 PM – 12:30 AM", timeRange(bar, "23:30", twelve))
        val late = """{"_id":"bar","name":"Bar","lat":48.86,"lng":2.34,"category":"Nightlife","time":"00:15","minutes":60}"""
        assertEquals("12:15 – 1:15 AM", timeRange(late, "21:00", twelve))
    }

    @Test
    fun theLocaleClockComesFromItsShortTimePattern() {
        val us = TripClock.of(Locale.US)
        assertEquals("9:00 – 10:30 AM", us.range(9 * 60, 90).replace('\u202F', ' '))
        assertEquals("09:00 – 10:30", TripClock.of(Locale.UK).range(9 * 60, 90))
        assertEquals("1:05 PM", us.time(13 * 60 + 5).replace('\u202F', ' '))
    }

    @Test
    fun roadDistancesUseMilesWhereRoadsDo() {
        assertEquals(TripDistance(10.0, TripDistanceUnit.KILOMETERS), TripDistance.road(10.0, Locale.GERMANY))
        val us = TripDistance.road(1.609344, Locale.US)
        assertEquals(TripDistanceUnit.MILES, us.unit)
        assertEquals(1.0, us.value, 1e-9)
        assertEquals(TripDistanceUnit.MILES, TripDistance.road(1.0, Locale.UK).unit)
    }
}

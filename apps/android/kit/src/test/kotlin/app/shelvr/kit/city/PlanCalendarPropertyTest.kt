package app.shelvr.kit.city

import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PlanCalendarPropertyTest {
    private data class Venue(val name: String, val lat: Double, val lng: Double, val appleId: String?)

    private val addresses = listOf(41.39 to 2.17, 41.40 to 2.18)
    private val names = listOf("Bar", "Café  Central", " Café Central", "Café\uFEFFCentral", "Café\u001FCentral", "Café", "Café\u001F", "Café\u180ECentral", "Bodega", "Long ".repeat(30))
    private val appleIds = listOf("I1", "I2", "I3", " I1 ", "I1\u00A0", "  ", null)

    private fun Random.venue(): Venue {
        val (lat, lng) = addresses.random(this)
        return Venue(names.random(this), lat, lng, appleIds.random(this))
    }

    private val jsWhitespace = "\t\n\u000B\u000C\r \u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF"

    private fun asServerStores(name: String, max: Int = 80): String =
        name.map { if (it in jsWhitespace) ' ' else it }.joinToString("").split(' ').filter { it.isNotEmpty() }.joinToString(" ").take(max).trimEnd(' ')

    private fun storedId(id: String?): String? = id?.let { asServerStores(it, 100) }?.ifEmpty { null }

    private fun sameVenue(saved: Venue, picked: Venue): Boolean {
        if (saved.lat != picked.lat || saved.lng != picked.lng) return false
        val savedId = storedId(saved.appleId)
        val pickedId = storedId(picked.appleId)
        if (savedId != null && pickedId != null) return savedId == pickedId
        return asServerStores(saved.name) == asServerStores(picked.name)
    }

    @Test
    fun aSavedPlanMatchesAnEveningOnlyWhenEveryStopIsTheSameVenueInOrder() {
        val random = Random(20261217)
        var sameAddressOtherVenue = 0
        var renamedOnSave = 0
        var idTidiedOnSave = 0
        repeat(2_000) {
            val saved = List(random.nextInt(1, 4)) { random.venue() }
            val picked = saved.map { if (random.nextBoolean()) it else random.venue() }
                .let { if (random.nextInt(10) == 0) it.drop(1) else it }
            val plan = SavedDatePlan(
                "p",
                "Barcelona",
                "2026-12-05",
                saved.map { SavedDatePlan.Stop(asServerStores(it.name), it.lat, it.lng, appleId = storedId(it.appleId)) },
            )
            val evening = picked.map {
                EveningStop(slot = "first", source = "saved", name = it.name, lat = it.lat, lng = it.lng, appleId = it.appleId)
            }
            val expected = saved.size == picked.size && saved.zip(picked).all { (a, b) -> sameVenue(a, b) }
            if (saved.zip(picked).any { (a, b) -> a.lat == b.lat && a.lng == b.lng && !sameVenue(a, b) }) {
                sameAddressOtherVenue++
            }
            if (saved.zip(picked).any { (a, b) -> a.appleId == null && sameVenue(a, b) && a.name != b.name }) renamedOnSave++
            if (saved.zip(picked).any { (a, b) -> sameVenue(a, b) && storedId(a.appleId) != null && b.appleId != storedId(a.appleId) && b.appleId?.isNotBlank() == true }) idTidiedOnSave++
            assertEquals("$saved vs $picked", expected, plan.matches(evening, listId = null))
        }
        assertTrue(sameAddressOtherVenue > 0)
        assertTrue(renamedOnSave > 0)
        assertTrue(idTidiedOnSave > 0)
    }
}

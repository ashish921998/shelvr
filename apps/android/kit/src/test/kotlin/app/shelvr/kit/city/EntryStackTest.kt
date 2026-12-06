package app.shelvr.kit.city

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class EntryStackTest {
    @Test
    fun aScreenThatIsNoLongerOnTopCannotMoveTheStack() {
        val trip = EntryStack.start("city").push(0, "trip")!!
        val addStop = trip.push(1, "add-stop")!!
        val back = addStop.pop(1)
        assertNull(back)
        val returned = addStop.pop(2)!!
        assertEquals(listOf("city", "trip"), returned.entries.map { it.route })
        assertNull(returned.pop(2))
        assertNull(returned.replace(2, "trip-plan"))
        assertNull(returned.push(2, "edit"))
    }

    @Test
    fun aReopenedScreenGetsANewIdentity() {
        val trip = EntryStack.start("city").push(0, "trip")!!
        val addStop = trip.push(1, "add-stop")!!
        val reopened = addStop.pop(2)!!.push(1, "add-stop")!!
        assertEquals(3L, reopened.top.id)
        assertNull(reopened.pop(2))
        assertNull(reopened.replace(2, "trip"))
    }

    @Test
    fun replacingTheTopGivesTheNewScreenItsOwnIdentity() {
        val form = EntryStack.start("city").push(0, "new-trip")!!
        val trip = form.replace(1, "trip")!!
        assertEquals(listOf("city", "trip"), trip.entries.map { it.route })
        assertEquals(2L, trip.top.id)
        assertNull(trip.replace(1, "trip-again"))
    }
}

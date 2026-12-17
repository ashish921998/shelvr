package app.shelvr.kit.city

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class TripSubmissionTest {
    private fun submission(): TripSubmission {
        var n = 0
        return TripSubmission { "op${++n}" }
    }

    private val lisbon = CityCalls.planTrip("Lisbon", 3, "balanced", listOf("food"), null, "", "en", null)

    @Test
    fun aRetryOfTheSameFormSendsTheSameOperationId() {
        val sub = submission()
        val first = sub.stamp(lisbon)
        val retry = sub.stamp(CityCalls.planTrip("Lisbon", 3, "balanced", listOf("food"), null, "", "en", null))
        assertEquals(first, retry)
        assertEquals(lisbon.args + ("operationId" to first.args["operationId"]), first.args)
    }

    @Test
    fun anEditedFormGetsANewOperationId() {
        val sub = submission()
        val first = sub.stamp(lisbon)
        val edited = sub.stamp(CityCalls.planTrip("Lisbon", 4, "balanced", listOf("food"), null, "", "en", null))
        assertNotEquals(first.args["operationId"], edited.args["operationId"])
        assertNotEquals(edited.args["operationId"], sub.stamp(lisbon).args["operationId"])
    }

    @Test
    fun aFinishedFormStartsANewTripWithANewOperationId() {
        val sub = submission()
        val blank = CityCalls.createBlankTrip("Trip", listOf("PT"), "Lisbon", 3, null, null, null)
        val first = sub.stamp(blank).args["operationId"]
        assertEquals(first, sub.stamp(blank).args["operationId"])
        sub.finish()
        assertNotEquals(first, sub.stamp(blank).args["operationId"])
    }
}

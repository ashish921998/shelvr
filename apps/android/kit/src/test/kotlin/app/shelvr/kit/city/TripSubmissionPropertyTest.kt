package app.shelvr.kit.city

import java.time.LocalDate
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TripSubmissionPropertyTest {
    private fun Random.planned() = CityCalls.planTrip(
        listOf("Lisbon", "Porto").random(this), nextInt(1, 3), listOf("easy", "packed").random(this),
        listOf(listOf("food"), emptyList()).random(this), listOf(null, LocalDate.of(2027, 1, 2)).random(this),
        listOf("", "Hotel").random(this), "en", listOf(null, "list").random(this),
    )

    private fun Random.blank() = CityCalls.createBlankTrip(
        listOf("Spain", "Weekend").random(this), listOf(listOf("ES"), listOf("ES", "PT")).random(this), "",
        nextInt(1, 3), listOf(null, LocalDate.of(2027, 1, 2)).random(this),
        listOf(null, TripSearchPlace("Hotel", 1.0, 2.0)).random(this), listOf(null, "Y292ZXI=").random(this),
    )

    @Test
    fun everyResendOfOneFormCarriesItsIdAndAChangedFormGetsANewOne() {
        val random = Random(20261217)
        var resends = 0
        var changes = 0
        repeat(200) {
            var next = 0
            val submission = TripSubmission { "op-${next++}-${random.nextLong()}" }
            val form: Random.() -> ConvexCall = if (random.nextBoolean()) { { planned() } } else { { blank() } }
            var previous: Pair<ConvexCall, String>? = null
            val seen = mutableSetOf<String>()
            repeat(random.nextInt(1, 12)) {
                val call = previous?.first?.takeIf { random.nextInt(3) > 0 } ?: random.form()
                val sent = submission.tag(call)
                val id = sent.args.getValue("operationId") as String
                assertEquals(call.name, sent.name)
                assertEquals(call.args, sent.args - "operationId")
                when (previous?.first) {
                    call -> {
                        assertEquals(previous!!.second, id)
                        resends++
                    }
                    else -> {
                        assertTrue("$id was used for another form", seen.add(id))
                        if (previous != null) changes++
                    }
                }
                previous = call to id
            }
        }
        assertTrue(resends > 100 && changes > 100)
    }

    @Test
    fun aFormChangedAndChangedBackIsANewTrip() {
        var next = 0
        val submission = TripSubmission { "op-${next++}" }
        val lisbon = CityCalls.planTrip("Lisbon", 3, "easy", emptyList(), null, "", "en", null)
        val porto = CityCalls.planTrip("Porto", 3, "easy", emptyList(), null, "", "en", null)
        val first = submission.tag(lisbon).args["operationId"]
        assertEquals(first, submission.tag(lisbon).args["operationId"])
        submission.tag(porto)
        assertNotEquals(first, submission.tag(lisbon).args["operationId"])
    }
}

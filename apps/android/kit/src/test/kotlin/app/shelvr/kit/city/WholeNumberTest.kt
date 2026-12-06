package app.shelvr.kit.city

import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class WholeNumberTest {
    @Test
    fun onlyWholeNumbersInIntRangeDecode() {
        assertEquals(3, Json.decodeFromString(WholeNumber, "3.0"))
        assertEquals(-2, Json.decodeFromString(WholeNumber, "-2"))
        for (bad in listOf("2.7", "1e12")) {
            assertThrows(bad, SerializationException::class.java) { Json.decodeFromString(WholeNumber, bad) }
        }
    }
}

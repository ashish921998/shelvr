package app.shelvr.kit.city

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlanFailureTest {
    @Test
    fun onlyAProRequiredConvexErrorOpensTheProGate() {
        assertTrue(PlanFailure.isProRequired("""{"code":"pro_required"}"""))
        assertFalse(PlanFailure.isProRequired("""{"code":"rate_limited"}"""))
        assertFalse(PlanFailure.isProRequired("\"pro_required\""))
        assertFalse(PlanFailure.isProRequired("not json"))
        assertFalse(PlanFailure.isProRequired(null))
    }

    @Test
    fun voteLinksOpenTheWebVotePage() {
        assertEquals("https://tryshelvr.app/p/abc_123", PlanFailure.voteUrl("abc_123"))
        assertEquals("https://tryshelvr.app/p/a%20b%2Fc", PlanFailure.voteUrl("a b/c"))
        assertEquals("http://localhost:3000/p/t", PlanFailure.voteUrl("t", "http://localhost:3000/"))
        assertEquals("https://tryshelvr.app/p/t", PlanFailure.voteUrl("t", ""))
    }
}

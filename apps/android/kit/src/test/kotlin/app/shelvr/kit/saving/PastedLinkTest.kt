package app.shelvr.kit.saving

import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue

class PastedLinkTest {
    @Test fun extractsTheSameLinksAsTheExpoField() {
        listOf(
            "https://example.com/a!" to "https://example.com/a!",
            "  bücher.de  " to "bücher.de",
            "Read this https://example.org/Function_(math))." to "https://example.org/Function_(math)",
            "See https://example.org/x. https://example.org/y" to "https://example.org/x",
            "See example.com or https://example.org/y" to "https://example.org/y",
        ).forEach { (input, expected) -> assertEquals(input, expected, PastedLink.parse(input)?.url) }
        listOf("see example.com later", "hello", "  ").forEach { assertNull(it, PastedLink.parse(it)) }
    }

    @Test fun retriesOnlyReuseAnOperationForTheSameLink() {
        val first = PastedLink.parse("example.com")!!
        assertTrue(first.operationId.startsWith("link:"))
        assertEquals(first.operationId, PastedLink.parse(" example.com ", retrying = first)?.operationId)
        assertNotEquals(first.operationId, PastedLink.parse("example.org", retrying = first)?.operationId)
    }

    @Test fun distinguishesPlanDenialsFromTransientFailures() {
        val refused = SaveRefused.fromConvexErrorData("""{"code":"pro_required","message":"Pro required"}""")
        assertEquals("pro_required", SaveRefused.stage(refused))
        assertEquals("other", SaveRefused.stage(SaveRefused.fromConvexErrorData("""{"kind":"RateLimited"}""")))
        assertEquals("other", SaveRefused.stage(SaveRefused.fromConvexErrorData("not json")))
        assertEquals("other", SaveRefused.stage(java.io.IOException("network")))
    }
}

package app.shelvr.kit.platform.copy

import org.junit.Assert.assertEquals
import org.junit.Test

class CopyTemplateTest {
    @Test
    fun fillsNamedValuesLikeTheSwiftCopy() {
        assertEquals(
            "Agree to Terms and Privacy.",
            CopyTemplate.fill("Agree to %{terms} and %{privacy}.", mapOf("terms" to "Terms", "privacy" to "Privacy"), "en"),
        )
        assertEquals("Hi Ana", CopyTemplate.fill("Hi {{name}}", mapOf("name" to "Ana"), "en"))
        assertEquals("Left %{unknown}", CopyTemplate.fill("Left %{unknown}", emptyMap(), "en"))
        assertEquals("fr-CA", CopyTemplate.fill("%{locale}", mapOf("locale" to "ignored"), "fr-CA"))
    }
}

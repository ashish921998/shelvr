package app.shelvr.kit

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertNotNull
import org.junit.Test

class SharedTestDataTest {
    @Test
    fun theSharedFixturesAreOnTheTestClasspath() {
        for (name in listOf("city-rules.json", "city-plan-rules.json", "library-retry.json", "passport-badges.json", "passport-sections.json", "passport-story.json", "shared-list-place-identity.json", "place-identity.json")) {
            val text = javaClass.classLoader.getResource(name)?.readText()
            assertNotNull(name, text)
            Json.decodeFromString<JsonElement>(text!!)
        }
    }
}

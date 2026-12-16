package app.shelvr.kit.map

import app.shelvr.kit.city.fixture
import kotlinx.serialization.Serializable
import org.junit.Assert.assertEquals
import org.junit.Test

class PlaceIdentityTest {
    @Serializable
    data class Place(val name: String, val lat: Double, val lng: Double)

    @Serializable
    data class Name(val name: String, val words: List<String>, val key: String)

    @Serializable
    data class Namesake(val a: Place, val b: Place, val same: Boolean)

    @Serializable
    data class Vectors(val names: List<Name>, val namesakes: List<Namesake>)

    @Test
    fun namesSplitKeyAndMatchAsTheServerRecorded() {
        val vectors = fixture<Vectors>("place-identity.json")
        for (name in vectors.names) {
            assertEquals(name.name, name.words, Text.words(name.name))
            assertEquals(name.name, name.key, Text.key(name.name))
        }
        for (pair in vectors.namesakes) {
            assertEquals(
                "${pair.a.name} / ${pair.b.name}",
                pair.same,
                PlaceIdentity.nearNamesake(pair.a.name, pair.a.lat, pair.a.lng, pair.b.name, pair.b.lat, pair.b.lng),
            )
        }
    }
}

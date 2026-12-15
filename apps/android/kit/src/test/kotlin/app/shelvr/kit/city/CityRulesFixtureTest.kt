package app.shelvr.kit.city

import app.shelvr.kit.map.MapVisit
import app.shelvr.kit.map.Text
import kotlinx.serialization.Serializable
import org.junit.Assert.assertEquals
import org.junit.Test

class CityRulesFixtureTest {
    @Serializable
    private data class CityRules(
        val pins: List<CityPlace>,
        val link: CityVotes,
        val cases: List<List<Int>>,
        val date: CityDate,
        val rounds: List<List<Int>>,
        val expected: Expected,
    ) {
        @Serializable
        data class Expected(val keys: List<String>, val same: List<Boolean>, val swaps: List<Int?>)
    }

    @Serializable
    private data class Stamps(val pins: List<StampPin>, val visits: List<MapVisit>)

    @Serializable
    private data class StampPin(val itemId: String, val name: String, val lat: Double, val lng: Double, val appleId: String? = null)

    @Serializable
    private data class PlanRules(
        val date: CityDate,
        val taps: List<String>,
        val pairs: List<List<Int>>,
        val stamps: Stamps,
        val expected: Expected,
    ) {
        @Serializable
        data class Expected(val walk: List<Evening?>, val pairs: List<Boolean>, val stamps: List<Int>)
    }

    @Test
    fun kotlinUsesTheCityVoteAndDateResultsGeneratedByExpo() {
        val vectors = fixture<CityRules>("city-rules.json")
        assertEquals(vectors.expected.keys, vectors.pins.map { Text.key(it.name) })
        assertEquals(
            vectors.expected.same,
            vectors.cases.map { indices -> vectors.link.sameSelection(indices.map { vectors.pins[it] }, vectors.pins) },
        )
        val evening = vectors.date.evenings.first()
        assertEquals(vectors.expected.swaps, vectors.rounds.map { vectors.date.swap(evening, true, it.toSet())?.first })
    }

    @Test
    fun dateSwapsAndPairsFollowTheExpoWalk() {
        val vectors = fixture<PlanRules>("city-plan-rules.json")
        var walk = DateWalk(vectors.date.evenings.first())
        val evenings = vectors.taps.map { tap ->
            walk = walk.next(vectors.date, tap == "first") ?: walk
            walk.evening
        }
        assertEquals(vectors.expected.walk, evenings)
        assertEquals(
            vectors.expected.pairs,
            vectors.pairs.map { (a, b) -> vectors.date.stops[a].pairs(vectors.date.stops[b]) },
        )
    }

    @Test
    fun visitStampsMarkTheSamePinsAsExpo() {
        val vectors = fixture<PlanRules>("city-plan-rules.json")
        val pins = vectors.stamps.pins.map { CityPlace(it.itemId, it.name, it.lat, it.lng, it.appleId) }
        val visited = CityPlace.visited(vectors.stamps.visits, pins)
        assertEquals(vectors.expected.stamps, pins.indices.filter { pins[it] in visited })
    }
}

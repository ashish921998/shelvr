package app.shelvr.kit.map

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DiscoverBoxTest {
    @Serializable
    private data class Camera(
        val latitude: Double,
        val longitude: Double,
        val zoom: Double,
        val tilt: Double = 0.0,
        val latitudeDelta: Double? = null,
        val longitudeDelta: Double? = null,
        val width: Double,
        val height: Double,
        val box: DiscoverBox?,
    )

    @Serializable
    private data class Vectors(val nearbyKm: Double, val cameras: List<Camera>, val nearby: List<Camera>)

    private val vectors = Json.decodeFromString<Vectors>(fixture("zoom-boxes.json"))

    @Test
    fun googleCameraBoxesMatchTheTypeScriptHelpers() {
        assertTrue(vectors.cameras.size > 20)
        for (row in vectors.cameras) {
            val box = DiscoverBox.visible(
                latitude = row.latitude,
                longitude = row.longitude,
                zoom = row.zoom,
                width = row.width,
                height = row.height,
                tilt = row.tilt,
                latitudeDelta = row.latitudeDelta,
                longitudeDelta = row.longitudeDelta,
            )
            assertEquals(row.toString(), row.box, box)
        }
    }

    @Test
    fun nearbyReachMatchesTheTypeScriptHelpers() {
        assertEquals(DiscoverBox.NEARBY_KM, vectors.nearbyKm, 0.0)
        for (row in vectors.nearby) {
            val visible = requireNotNull(DiscoverBox.visible(row.latitude, row.longitude, row.zoom, row.width, row.height))
            assertEquals(row.toString(), row.box, visible.includingNearby(row.latitude, row.longitude))
        }
    }

    @Test
    fun nearbyReachMatchesTheSwiftVector() {
        val box = DiscoverBox(west = -9.3, south = 38.65, east = -9.0, north = 38.8)
        assertEquals(DiscoverBox(west = -10.5, south = 38.0, east = -8.0, north = 39.25), box.includingNearby(38.72, -9.14))
    }

    @Test
    fun anUnreadableCameraGivesNoBox() {
        assertEquals(null, DiscoverBox.visible(Double.NaN, 0.0, 5.0, 412.0, 915.0))
        assertEquals(null, DiscoverBox.visible(38.72, -9.14, 5.0, 0.0, 915.0))
    }
}

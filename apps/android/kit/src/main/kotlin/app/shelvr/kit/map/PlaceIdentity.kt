package app.shelvr.kit.map

import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

internal object PlaceIdentity {
    fun km(lat: Double, lng: Double, otherLat: Double, otherLng: Double): Double {
        val r = Math.PI / 180
        val h = sin((otherLat - lat) * r / 2).pow(2) + cos(lat * r) * cos(otherLat * r) * sin((otherLng - lng) * r / 2).pow(2)
        return 12742 * asin(min(1.0, sqrt(h)))
    }

    fun nameWithin(name: String, other: String): Boolean {
        val a = Text.words(name)
        val b = Text.words(other)
        val (short, long) = if (a.size <= b.size) a to b else b to a
        if (short.isEmpty()) return false
        return (0..long.size - short.size).any { long.subList(it, it + short.size) == short }
    }

    fun nearNamesake(name: String, lat: Double, lng: Double, otherName: String, otherLat: Double, otherLng: Double): Boolean {
        if (km(lat, lng, otherLat, otherLng) > 0.3) return false
        return Text.key(name) == Text.key(otherName) || nameWithin(name, otherName)
    }
}

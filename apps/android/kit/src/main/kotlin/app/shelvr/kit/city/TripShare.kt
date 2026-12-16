package app.shelvr.kit.city

import app.shelvr.kit.library.LibraryCity
import app.shelvr.kit.passport.PassportSection
import java.net.URI

object TripShare {
    fun create(trip: String) = ConvexCall("tripShares:createShare", mapOf("tripId" to trip))

    fun confirmsInvite(existing: String?) = existing == null

    fun url(deployment: URI, token: String): String? {
        val host = deployment.host?.takeIf { it.endsWith(".convex.cloud") } ?: return null
        return URI("https", host.removeSuffix(".cloud") + ".site", "/trip/shared/$token", null).toASCIIString()
    }
}

object CityCover {
    fun of(cities: List<LibraryCity>, city: String): LibraryCity? {
        val key = PassportSection.cityKey(city)
        return cities.firstOrNull { PassportSection.cityKey(it.city) == key }
    }
}

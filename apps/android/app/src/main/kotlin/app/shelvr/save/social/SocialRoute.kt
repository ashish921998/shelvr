package app.shelvr.save.social

import app.shelvr.kit.city.PlanLink
import androidx.compose.runtime.Composable
import app.shelvr.kit.links.AppLink
import app.shelvr.save.BuildConfig
import app.shelvr.save.passport.PassportDestination

sealed interface SocialRoute {
    data object Trips : SocialRoute

    data object TripLinks : SocialRoute

    data class Lists(val collections: Boolean) : SocialRoute

    data object NewList : SocialRoute

    data class Detail(val id: String, val joined: Boolean) : SocialRoute

    data class Join(val token: String) : SocialRoute

    data class AddPlace(val listId: String, val city: String?) : SocialRoute

    data class Passport(val cardCity: String?) : SocialRoute

    data object Story : SocialRoute

    data class Friend(val token: String, val compare: Boolean) : SocialRoute

    data class StampPlaces(val city: String?) : SocialRoute

    data object CityStamps : SocialRoute

    companion object {
        fun from(link: AppLink): SocialRoute? {
            val second = link.path.getOrNull(1)?.takeIf { it.isNotEmpty() && link.path.size == 2 }
            return when (link.path.firstOrNull()) {
                "trips" -> Trips
                "shared-trip-links" -> TripLinks
                "shared-lists" -> Lists(collections = false)
                "collections" -> Lists(collections = true)
                "new-shared-list" -> NewList
                "shared-list" -> second?.let { Detail(it, link.parameter("joined") == "1") }
                "list-invite" -> second?.let(::Join)
                "add-list-place" -> link.parameter("listId")?.takeIf { it.isNotEmpty() }?.let { AddPlace(it, link.parameter("city")) }
                "passport" -> Passport(null)
                "passport-card" -> Passport(link.parameter("city"))
                "passport-story" -> Story
                "passport-invite" -> second?.let { Friend(it, link.parameter("compare") == "1") }
                "already-been" -> StampPlaces(null)
                "next-to-stamp" -> StampPlaces(link.parameter("city").orEmpty())
                "city-stamps" -> CityStamps
                else -> null
            }
        }

        fun list(id: String, joined: Boolean = false) = "/shared-list/${PlanLink.encode(id)}" + if (joined) "?joined=1" else ""

        val preview: Boolean get() = BuildConfig.SHELVR_VARIANT != "production"
    }
}

@Composable
fun SocialDestination(route: SocialRoute, open: (String) -> Unit, replace: (String) -> Unit, back: () -> Unit, isTop: () -> Boolean) {
    val leave: () -> Unit = { if (isTop()) back() }
    when (route) {
        SocialRoute.Trips -> TripsScreen(open, back)
        SocialRoute.TripLinks -> TripLinksScreen(back)
        is SocialRoute.Lists -> SharedListsScreen(route.collections, open, back)
        SocialRoute.NewList -> CreateListScreen(back) { if (isTop()) replace(SocialRoute.list(it)) }
        is SocialRoute.Detail -> SharedListScreen(route.id, route.joined, open, back, leave)
        is SocialRoute.Join -> JoinListScreen(route.token, back, joined = { if (isTop()) replace(it) })
        is SocialRoute.AddPlace -> AddListPlaceScreen(route.listId, route.city, back, leave)
        else -> PassportDestination(route, open, replace, back, isTop)
    }
}

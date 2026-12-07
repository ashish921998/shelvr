package app.shelvr.save.social

import app.shelvr.kit.links.AppLink
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SocialRouteTest {
    private fun parse(route: String): SocialRoute? = AppLink.parse(route)?.let(SocialRoute::from)

    @Test
    fun readsTheSwiftRoutesForListsTripsAndPassport() {
        assertEquals(SocialRoute.Trips, parse("/trips"))
        assertEquals(SocialRoute.TripLinks, parse("/shared-trip-links"))
        assertEquals(SocialRoute.Lists(collections = false), parse("/shared-lists"))
        assertEquals(SocialRoute.Lists(collections = true), parse("/collections"))
        assertEquals(SocialRoute.NewList, parse("/new-shared-list"))
        assertEquals(SocialRoute.Detail("k1", joined = true), parse("/shared-list/k1?joined=1"))
        assertEquals(SocialRoute.AddPlace("k1", "Lisbon"), parse("/add-list-place?listId=k1&city=Lisbon"))
        assertEquals(SocialRoute.Passport(null), parse("/passport"))
        assertEquals(SocialRoute.Passport("São Paulo"), parse("/passport-card?city=S%C3%A3o%20Paulo&surface=stamp"))
        assertEquals(SocialRoute.Story, parse("/passport-story"))
        assertEquals(SocialRoute.StampPlaces(null), parse("/already-been"))
        assertEquals(SocialRoute.StampPlaces("Rome"), parse("/next-to-stamp?city=Rome"))
        assertEquals(SocialRoute.CityStamps, parse("/city-stamps"))
    }

    @Test
    fun invitesArriveFromWebAndAppLinks() {
        assertEquals(SocialRoute.Join("tok"), parse("https://tryshelvr.app/l/tok"))
        assertEquals(SocialRoute.Join("tok"), parse("shelvr-preview://list-invite/tok"))
        assertEquals(SocialRoute.Friend("tok", compare = false), parse("https://tryshelvr.app/passport/tok"))
        assertEquals(SocialRoute.Friend("tok", compare = true), parse("shelvr://passport-invite/tok?compare=1"))
    }

    @Test
    fun theListLinkSurvivesTheShellsSavedRoute() {
        assertEquals(SocialRoute.Detail("a b", joined = false), parse(SocialRoute.list("a b")))
        assertEquals(SocialRoute.Detail("k", joined = true), parse(SocialRoute.list("k", joined = true)))
    }

    @Test
    fun leavesOtherScreensAlone() {
        assertNull(parse("/shared-list"))
        assertNull(parse("/list-invite"))
        assertNull(parse("/add-list-place"))
        assertNull(parse("/cities"))
    }
}

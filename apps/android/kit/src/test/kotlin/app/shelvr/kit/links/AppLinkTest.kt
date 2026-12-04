package app.shelvr.kit.links

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AppLinkTest {
    private val table: List<Pair<List<String>, List<String>>> = listOf(
        listOf(
            "/", "/?a=1", "/#x", "shelvr://", "shelvr:///", "/map", "/map/", "/map?from=push", "/(map)",
            "/(app)/(tabs)/(map)",
        ) to listOf("map"),
        listOf(
            "/space/abc", "/digest/d1?from=push", "/(app)/(tabs)/(spaces)", "/(app)/(tabs)/(search)", "/(tabs)/(search)",
            "/new-space", "/manage-spaces?itemId=1", "/camera", "/trip/abc", "/trip/abc?city=Lisbon", "/plan/abc",
            "/plan/abc?city=Lisbon", "/(app)/plan/abc", "shelvr://space/abc", "shelvr-dev:///digest/d1?x=1",
            "shelvr-preview://digest/d1", "/home", "/(home)",
        ) to listOf("home"),
        listOf("/passport", "/(passport)", "/(app)/(tabs)/(passport)") to listOf("passport"),
        listOf("/(trips)") to listOf("trips"),
        listOf(
            "shelvr://auth/callback?code=test", "shelvr:///auth/callback?code=test",
            "shelvr-preview:///auth/callback?code=test", "shelvr-preview://auth/callback?code=test",
            "https://tryshelvr.app/auth/callback", "https://tryshelvr.app/auth/callback?code=verification-code",
            "https://shelvr-web.vercel.app/auth/callback", "https://TRYSHELVR.APP/auth/callback",
        ) to listOf("sign-in"),
        listOf(
            "https://tryshelvr.app/l/token", "https://tryshelvr.app/l/token/", "https://shelvr-web.vercel.app/l/token",
            "shelvr:///l/token", "shelvr-preview:///l/token", "shelvr://list-invite/token", "/l/token",
        ) to listOf("list-invite", "token"),
        listOf("https://shelvr-web.vercel.app/passport/token", "shelvr://passport-invite/token") to
            listOf("passport-invite", "token"),
        listOf("shelvr://expo-sharing", "shelvr-preview://expo-sharing?x=1") to listOf("share"),
        listOf("/trip-plan/abc") to listOf("trip-plan", "abc"),
        listOf("/passport/abc", "shelvr:///passport/abc") to listOf("passport", "abc"),
        listOf("/city/New%20York", "shelvr://city/New%20York") to listOf("city", "New York"),
        listOf("/item/abc", "shelvr://item/abc", "https://tryshelvr.app/item/abc") to listOf("item", "abc"),
        listOf("/add", "shelvr:///add") to listOf("add"),
    )

    @Test
    fun resolvesEveryLinkShape() {
        for ((inputs, expected) in table) {
            for (input in inputs) assertEquals(input, expected, AppLink.parse(input)?.path)
        }
    }

    @Test
    fun keepsRoutesThatOnlyStartLikeARetiredOrTabRoute() {
        for (name in listOf("spaceship", "maple", "planner", "add", "passport-card", "date-plan", "plan-gate", "trips")) {
            assertEquals(listOf(name), AppLink.parse("/$name")?.path)
        }
    }

    @Test
    fun sendsAShareToOnboardingBeforeOnboardingFinishes() {
        assertEquals(listOf("onboarding"), AppLink.parse("shelvr://expo-sharing", onboarded = false)?.path)
        assertEquals(listOf("share"), AppLink.parse("shelvr://expo-sharing", onboarded = true)?.path)
    }

    @Test
    fun carriesNavigationParametersOnly() {
        assertEquals(
            listOf(QueryItem("city", "A+B"), QueryItem("city", "Lisbon")),
            AppLink.parse("/?city=A%2BB&city=Lisbon#x")?.query,
        )
        assertEquals(listOf(QueryItem("from", "push")), AppLink.parse("/map?from=push")?.query)
        assertEquals("x", AppLink.parse("/#x")?.fragment)
        assertEquals(emptyList<QueryItem>(), AppLink.parse("shelvr://auth/callback?code=test")?.query)
        assertEquals(emptyList<QueryItem>(), AppLink.parse("shelvr://digest/abc?from=push")?.query)
        assertEquals(emptyList<QueryItem>(), AppLink.parse("/trip/abc?city=Lisbon")?.query)
        assertNull(AppLink.parse("/digest/abc#x")?.fragment)
        assertEquals(emptyList<QueryItem>(), AppLink.parse("https://tryshelvr.app/l/token?utm=x")?.query)
        assertEquals(listOf(QueryItem("flag", null)), AppLink.parse("/item/a?flag")?.query)
    }

    @Test
    fun refusesLinksFromAnywhereElse() {
        for (input in listOf(
            "https://example.com/auth/callback", "https://example.com/space/abc", "http://tryshelvr.app/l/t",
            "https://tryshelvr.app:8443/l/t", "https://user@tryshelvr.app/l/t", "//example.com", "random",
            "exp://127.0.0.1:8081/--/item/a", "javascript:alert(1)", "/city/New York", "/city/%E0%A4", "/city/%4",
            "/item/%+41", "/item/a%+0b", "/item/a?x=%zz", "/item/a?%G1=x", "/item/a#b%zz", "/item/a#b#c", "/item/[x]",
            "/digest/d1?x=%zz", "",
        )) {
            assertNull(input, AppLink.parse(input))
        }
    }

    @Test
    fun passportAndListActionLinksKeepTheirDestinationArguments() {
        for (route in listOf("already-been", "next-to-stamp", "city-stamps", "city-card", "add-list-place")) {
            val link = AppLink.parse("shelvr-preview:///$route?city=New%20York&listId=ref")
            assertEquals(listOf(route), link?.path)
            assertEquals("New York", link?.parameter("city"))
            assertEquals("ref", link?.parameter("listId"))
        }
    }

    @Test
    fun aLinksRouteParsesBackToTheSameLink() {
        val inputs = table.flatMap { it.first } + listOf(
            "/?city=A%2BB&city=Lisbon#x", "/go-out?city=S%C3%A3o%20Paulo&listId=a%26b", "/city/a%2Fb", "/item/a?flag",
            "/date-plan?city=Lisbon#top%20part",
        )
        for (input in inputs) {
            val link = AppLink.parse(input)!!
            assertEquals(input, link, AppLink.parse(link.route))
        }
        assertEquals("/city/S%C3%A3o%20Paulo", AppLink(listOf("city", "São Paulo")).route)
    }
}

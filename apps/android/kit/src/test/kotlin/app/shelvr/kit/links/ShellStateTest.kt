package app.shelvr.kit.links

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class ShellStateTest {
    private fun link(input: String) = AppLink.parse(input)!!

    private val deep = ShellState(HomeTab.LIBRARY, listOf(link("/item/a"), link("/city/Lisbon")))

    @Test
    fun anIncomingLinkReplacesTheStack() {
        assertEquals(ShellState(HomeTab.LIBRARY, listOf(link("/trip-plan/t"))), deep.navigate(link("/trip-plan/t")))
        assertEquals(
            ShellState(HomeTab.LIBRARY, listOf(link("/list-invite/tok"))),
            deep.navigate(link("https://tryshelvr.app/l/tok")),
        )
    }

    @Test
    fun tabLinksAndRetiredScreensOpenATabWithNothingOnTop() {
        for (input in listOf("/", "/map", "shelvr://expo-sharing", "/plan-gate")) {
            assertEquals(input, ShellState(HomeTab.MAP), deep.navigate(link(input)))
        }
        for (input in listOf("/home", "/(home)", "/digest/d1?from=push", "/space/abc", "/plan/abc?city=Lisbon")) {
            assertEquals(input, ShellState(HomeTab.LIBRARY), ShellState().navigate(link(input)))
        }
    }

    @Test
    fun addOpensPasteALinkOverTheLibrary() {
        val pasting = deep.navigate(link("/add"))
        assertEquals(ShellState(HomeTab.LIBRARY, listOf(link("/add"))), pasting)
        assertEquals(link("/add"), pasting.overlay)
        assertEquals(ShellState(HomeTab.LIBRARY), pasting.back())
        val fromAddSpots = ShellState().open(link("/add-spots")).open(link("/add"))
        assertEquals(listOf("/add-spots", "/add"), fromAddSpots.routes)
        assertEquals(listOf("/add-spots"), fromAddSpots.close(link("/add")).routes)
    }

    @Test
    fun paywallOpensOverWhateverIsShowing() {
        val paywall = deep.navigate(link("/paywall"))
        assertEquals(listOf("/item/a", "/city/Lisbon", "/paywall"), paywall.routes)
        assertEquals(link("/paywall"), paywall.overlay)
        assertEquals(deep, paywall.close(link("/paywall")))
    }

    @Test
    fun aSecondCopyOfTheOpenOverlayOpensNothingMore() {
        val paywall = deep.navigate(link("/paywall"))
        assertSame(paywall, paywall.navigate(link("/paywall")))
        val pasting = ShellState().open(link("/add-spots")).open(link("/add"))
        assertSame(pasting, pasting.open(link("/add")))
    }

    @Test
    fun onlyPaywallAddAndPhotoOverlayTheScreenBelow() {
        assertEquals(link("/photo"), deep.open(link("/photo")).overlay)
        assertNull(deep.overlay)
        assertNull(ShellState().open(link("/add-spots")).overlay)
        assertNull(ShellState().open(link("/settings")).overlay)
    }

    @Test
    fun closingALinkThatIsNoLongerOnTopLeavesTheStack() {
        val covered = deep.open(link("/add")).open(link("/item/b"))
        assertSame(covered, covered.close(link("/add")))
    }

    @Test
    fun anOAuthCallbackLeavesNavigationAlone() {
        assertSame(deep, deep.navigate(link("https://tryshelvr.app/auth/callback?code=x")))
    }

    @Test
    fun openingPushesOnTopAndATabRouteGoesHome() {
        val opened = ShellState().open(link("/add-spots")).open(link("/item/a"))
        assertEquals(listOf("/add-spots", "/item/a"), opened.routes)
        assertEquals(ShellState(HomeTab.LIBRARY), opened.open(link("/home")))
        assertEquals(listOf("/add-spots", "/item/a", "/map?city=Lisbon"), opened.open(link("/map?city=Lisbon")).routes)
    }

    @Test
    fun backPopsTheStackThenReturnsToTheMap() {
        assertEquals(listOf("/item/a"), deep.back().routes)
        assertEquals(ShellState(HomeTab.LIBRARY), deep.back().back())
        assertEquals(ShellState(HomeTab.MAP), deep.back().back().back())
        assertEquals(ShellState(HomeTab.MAP), ShellState().back())
    }

    @Test
    fun goOutCarriesTheMapsCityOnlyFromTheMap() {
        assertEquals("/go-out?city=S%C3%A3o%20Paulo", ShellState().goOut("São Paulo").route)
        assertEquals("/go-out", ShellState().goOut(null).route)
        assertEquals("/go-out", ShellState(HomeTab.LIBRARY).goOut("Lisbon").route)
    }

    @Test
    fun restoresFromSavedRoutes() {
        assertEquals(deep, ShellState.restore(deep.tab.name, deep.routes))
        assertEquals(ShellState(), ShellState.restore(null, null))
        assertEquals(ShellState(HomeTab.MAP, listOf(link("/item/a"))), ShellState.restore("GONE", listOf("/item/a", "random")))
    }
}

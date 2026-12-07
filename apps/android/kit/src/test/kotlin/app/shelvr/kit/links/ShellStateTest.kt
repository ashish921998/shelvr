package app.shelvr.kit.links

import org.junit.Assert.assertEquals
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
        for (input in listOf("/home", "/(home)", "/add", "/digest/d1?from=push", "/space/abc", "/plan/abc?city=Lisbon")) {
            assertEquals(input, ShellState(HomeTab.LIBRARY), ShellState().navigate(link(input)))
        }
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

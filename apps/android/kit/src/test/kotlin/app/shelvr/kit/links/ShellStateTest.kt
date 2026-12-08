package app.shelvr.kit.links

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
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
        for (input in listOf("/calendar", "/calendar?city=Lisbon")) {
            assertEquals(input, ShellState(HomeTab.CALENDAR), deep.navigate(link(input)))
        }
        assertEquals(ShellState(HomeTab.MAP), ShellState(HomeTab.CALENDAR).back())
    }

    @Test
    fun addOpensPasteALinkOverTheLibrary() {
        val pasting = deep.navigate(link("/add"))
        assertEquals(HomeTab.LIBRARY, pasting.tab)
        assertEquals(emptyList<String>(), pasting.routes)
        assertEquals(listOf(OverlayEntry(0, link("/add"))), pasting.overlays)
        assertEquals(emptyList<OverlayEntry>(), pasting.back().overlays)
        val fromAddSpots = ShellState().open(link("/add-spots")).open(link("/add"))
        assertEquals(listOf("/add-spots"), fromAddSpots.routes)
        assertEquals(link("/add"), fromAddSpots.overlay)
        assertEquals(emptyList<OverlayEntry>(), fromAddSpots.close(0).overlays)
        assertEquals(listOf("/add-spots"), fromAddSpots.close(0).routes)
    }

    @Test
    fun billingOpensAndClosesWithoutTouchingTheStack() {
        val pasting = deep.open(link("/add"))
        val billing = pasting.navigate(link("/paywall"))
        assertTrue(billing.billing)
        assertEquals(pasting.copy(billingFrom = pasting.nextOverlay), billing)
        assertSame(billing, billing.navigate(link("/paywall")))
        assertEquals(pasting, billing.closeBilling())
        assertTrue(pasting.keepsScreens(link("/paywall"), billing))
        assertEquals(listOf("/item/a", "/city/Lisbon", "/new-shared-list"), billing.open(link("/new-shared-list")).routes)
    }

    @Test
    fun aRepeatedAddUnderBillingIsIgnored() {
        val billing = ShellState().open(link("/add-spots")).open(link("/add")).navigate(link("/paywall"))
        assertSame(billing, billing.navigate(link("/add")))
        assertSame(billing, billing.open(link("/add")))
        assertTrue(billing.keepsScreens(link("/add"), billing.navigate(link("/add"))))
        assertFalse(ShellState().open(link("/add-spots")).let { it.keepsScreens(link("/add"), it.navigate(link("/add"))) })
    }

    @Test
    fun aScreenThatFinishesUnderAPhotoLeavesThePhotoOpen() {
        val photo = deep.navigate(link("/photo")).open(link("/paywall"))
        val left = photo.leave(1, link("/city/Lisbon"))
        assertEquals(listOf(link("/item/a")), left.stack)
        assertEquals(photo.overlays, left.overlays)
        assertTrue(left.billing)
        assertEquals(photo.stack, photo.back().stack)
    }

    @Test
    fun aScreenNoLongerOnTopCannotLeave() {
        assertSame(deep, deep.leave(0, link("/item/a")))
        assertSame(deep, deep.leave(1, link("/city/Paris")))
        assertSame(deep, deep.leave(2, link("/city/Lisbon")))
    }

    @Test
    fun aPhotoLinkOpensOverWhateverIsShowing() {
        val photo = deep.navigate(link("/photo"))
        assertEquals(deep.routes, photo.routes)
        assertEquals(link("/photo"), photo.overlay)
        assertEquals(link("/photo"), ShellState().navigate(link("/photo")).overlay)
        assertTrue(deep.keepsScreens(link("/photo"), photo))
        assertFalse(deep.keepsScreens(link("/item/b"), deep.navigate(link("/item/b"))))
    }

    @Test
    fun onlyAddAndPhotoAreOverlays() {
        assertNull(deep.overlay)
        assertNull(ShellState().open(link("/add-spots")).overlay)
        assertNull(ShellState().open(link("/settings")).overlay)
        assertNull(deep.open(link("/paywall")).overlay)
    }

    @Test
    fun closingALowerOverlayKeepsTheNewerOnesId() {
        val both = deep.open(link("/photo")).open(link("/add")).open(link("/photo"))
        assertEquals(listOf(0, 1, 2), both.overlays.map { it.id })
        val lowerClosed = both.close(0)
        assertEquals(listOf(OverlayEntry(1, link("/add")), OverlayEntry(2, link("/photo"))), lowerClosed.overlays)
        assertEquals(listOf(OverlayEntry(1, link("/add"))), lowerClosed.close(2).overlays)
        assertSame(lowerClosed, lowerClosed.close(0))
        assertEquals(3, lowerClosed.open(link("/add")).overlays.last().id)
    }

    @Test
    fun anIncomingScreenLinkDropsTheOverlaysButKeepsBilling() {
        val busy = deep.open(link("/photo")).open(link("/paywall"))
        val arrived = busy.navigate(link("/item/b"))
        assertEquals(listOf("/item/b"), arrived.routes)
        assertEquals(emptyList<OverlayEntry>(), arrived.overlays)
        assertTrue(arrived.billing)
    }

    @Test
    fun anOverlayThatArrivesUnderBillingWaitsUntilBillingCloses() {
        val drafting = deep.open(link("/add"))
        val billing = drafting.open(link("/paywall")).open(link("/photo"))
        assertEquals(drafting.overlays, billing.shownOverlays)
        assertEquals(link("/photo"), billing.overlay)
        val closed = billing.back()
        assertFalse(closed.billing)
        assertEquals(closed.overlays, closed.shownOverlays)
        assertEquals(listOf("/add", "/photo"), closed.shownOverlays.map { it.link.route })
    }

    @Test
    fun billingStaysAboveLaterOverlaysAfterARestore() {
        val billing = deep.open(link("/photo")).close(0).open(link("/paywall")).open(link("/add"))
        val restored = ShellState.restore(billing.tab.name, billing.routes, billing.savedOverlays, billing.billingFrom)
        assertEquals(billing, restored)
        assertEquals(emptyList<OverlayEntry>(), restored.shownOverlays)
        val reopened = deep.open(link("/photo")).close(0).open(link("/paywall"))
        val again = ShellState.restore(reopened.tab.name, reopened.routes, reopened.savedOverlays, reopened.billingFrom)
        assertEquals(emptyList<OverlayEntry>(), again.open(link("/photo")).shownOverlays)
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
        val covered = deep.open(link("/photo")).open(link("/add")).close(0).open(link("/paywall"))
        val restored = ShellState.restore(covered.tab.name, covered.routes, covered.savedOverlays, covered.billingFrom)
        assertEquals(covered.copy(nextOverlay = 2), restored)
        assertEquals(2, restored.open(link("/photo")).overlays.last().id)
        assertEquals(ShellState(), ShellState.restore(null, null))
        assertEquals(ShellState(HomeTab.MAP, listOf(link("/item/a"))), ShellState.restore("GONE", listOf("/item/a", "random")))
    }
}

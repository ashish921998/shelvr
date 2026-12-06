package app.shelvr.kit.city

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PlanRoutesTest {
    private fun link(path: String) = checkNotNull(PlanLink.parse(path)) { path }

    @Test
    fun onlyPersonalPlanningAndPlaceEditingNeedProOnEntry() {
        for (path in listOf("/date-plan", "/date-plan?city=Lisbon", "/new-trip", "/new-trip?mode=generate", "/edit-save-places?itemId=a")) {
            assertNotNull(path, PlanRoutes.proPlacement(link(path)))
        }
        for (path in listOf("/go-out?city=Lisbon", "/date-plan?listId=a&city=Lisbon", "/new-trip?listId=a", "/trip-plan/a", "/item/a")) {
            assertNull(path, PlanRoutes.proPlacement(link(path)))
        }
    }

    @Test
    fun lapsedMembersCanReachOnlySharedPlanningAndAccountRoutes() {
        for (path in listOf("/saves", "/item/a", "/date-plan?city=Lisbon", "/new-trip?listId=", "/date-plan?listId&listId=a", "/add")) {
            assertFalse(path, PlanRoutes.allowedWithoutPersonalAccess(link(path)))
        }
        for (path in listOf(
            "/settings", "/list-invite/t", "/shared-trip-links", "/collections",
            "/date-plan?listId=a&city=Lisbon", "/add-trip-stop?tripId=a&day=1",
        )) {
            assertTrue(path, PlanRoutes.allowedWithoutPersonalAccess(link(path)))
        }
    }

    @Test
    fun planReadsGatePersonalRoutesWhileSharedAccessRemainsAvailable() {
        for (path in listOf(
            "/settings", "/profile", "/paywall", "/collections", "/shared-list/a",
            "/list-invite/t", "/passport-invite/t", "/shared-trip-links", "/date-plan?listId=a",
            "/trip-plan/a", "/add-trip-stop?tripId=a",
        )) {
            assertFalse(path, PlanRoutes.needsLoadedPlan(link(path)))
        }
        for (path in listOf("/saves", "/item/a", "/new-trip", "/date-plan?listId&listId=a", "/add-list-place?listId=")) {
            assertTrue(path, PlanRoutes.needsLoadedPlan(link(path)))
        }
    }

    @Test
    fun cityLinksKeepReservedCharactersAndPlusSigns() {
        val parsed = link("/city/" + PlanLink.encode("São Paulo") + "?city=" + PlanLink.encode("A+B & C"))
        assertEquals(listOf("city", "São Paulo"), parsed.path)
        assertEquals("A+B & C", parsed.value("city"))
    }

    @Test
    fun aFragmentEndsTheLinkAndProtocolRelativeLinksAreRefused() {
        val fragment = link("/new-trip#x?listId=a")
        assertEquals(listOf("new-trip"), fragment.path)
        assertNull(fragment.value("listId"))
        assertEquals("a", link("/new-trip?listId=a#x").value("listId"))
        assertNull(PlanLink.parse("//evil.example/new-trip"))
        assertNull(PlanLink.parse("/city/100%"))
    }
}

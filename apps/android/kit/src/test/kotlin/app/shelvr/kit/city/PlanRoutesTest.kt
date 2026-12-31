package app.shelvr.kit.city

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PlanRoutesTest {
    private fun link(path: String) = checkNotNull(PlanLink.parse(path)) { path }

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

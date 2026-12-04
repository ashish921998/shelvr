package app.shelvr.kit.city

import java.net.URLDecoder
import java.nio.charset.StandardCharsets

data class PlanLink(val path: List<String>, val query: List<Pair<String, String?>>) {
    fun value(name: String): String? = query.firstOrNull { it.first == name }?.second

    companion object {
        private const val UNRESERVED = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"

        fun parse(link: String): PlanLink? {
            if (!link.startsWith("/") || link.startsWith("//")) return null
            val target = link.substringBefore('#')
            val pathPart = target.substringBefore('?')
            val queryPart = target.substringAfter('?', "")
            return runCatching {
                val path = pathPart.split('/').filter { it.isNotEmpty() }.map(::decode)
                val query = if (queryPart.isEmpty()) emptyList() else queryPart.split('&').map { item ->
                    val equals = item.indexOf('=')
                    if (equals < 0) decode(item) to null else decode(item.substring(0, equals)) to decode(item.substring(equals + 1))
                }
                PlanLink(path, query)
            }.getOrNull()
        }

        fun encode(value: String): String = buildString {
            for (byte in value.toByteArray(StandardCharsets.UTF_8)) {
                val char = (byte.toInt() and 0xff).toChar()
                if (char in UNRESERVED) append(char) else append("%%%02X".format(byte.toInt() and 0xff))
            }
        }

        private fun decode(value: String): String = URLDecoder.decode(value.replace("+", "%2B"), "UTF-8")
    }
}

object PlanRoutes {
    fun listId(link: PlanLink): String? = link.value("listId")?.takeIf { it.isNotEmpty() }

    fun needsLoadedPlan(link: PlanLink): Boolean = !allowedWithoutPersonalAccess(link)

    fun proPlacement(link: PlanLink): String? = when {
        link.path == listOf("edit-save-places") -> "edit_places"
        link.path == listOf("date-plan") && listId(link) == null -> "make_plan"
        link.path == listOf("new-trip") && listId(link) == null -> "plan_trip"
        else -> null
    }

    fun allowedWithoutPersonalAccess(link: PlanLink): Boolean = when (link.path.firstOrNull()) {
        "add-trip-stop", "shared-trip-links", "profile", "settings", "paywall", "list-invite", "passport-invite",
        "shared-lists", "shared-list", "collections", "trip-plan",
        -> true
        "date-plan", "go-out", "new-trip", "add-list-place" -> listId(link) != null
        else -> false
    }
}

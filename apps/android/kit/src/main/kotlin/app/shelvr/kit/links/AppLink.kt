package app.shelvr.kit.links

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction

data class QueryItem(val name: String, val value: String?)

data class AppLink(val path: List<String>, val query: List<QueryItem> = emptyList(), val fragment: String? = null) {
    fun parameter(name: String): String? = query.firstOrNull { it.name == name }?.value

    val route: String
        get() = buildString {
            append('/')
            append(path.joinToString("/") { encode(it, SEGMENT) })
            if (query.isNotEmpty()) {
                append('?')
                append(
                    query.joinToString("&") { item ->
                        encode(item.name, QUERY) + (item.value?.let { "=" + encode(it, QUERY) } ?: "")
                    },
                )
            }
            fragment?.let { append('#').append(encode(it, FRAGMENT)) }
        }

    companion object {
        private val WEB_HOSTS = setOf("tryshelvr.app", "shelvr-web.vercel.app")
        private val APP_SCHEMES = setOf("shelvr", "shelvr-preview", "shelvr-dev")
        private val TABS = setOf("(map)", "(home)", "(passport)", "(trips)")
        private val RETIRED = setOf(
            "(spaces)", "(search)", "spaces", "search", "space", "digest",
            "new-space", "manage-spaces", "camera", "trip", "plan",
        )

        private val URI = Regex("^(?:([^:/?#]+):)?(?://([^/?#]*))?([^?#]*)(?:\\?([^#]*))?(?:#(.*))?$")
        private val SCHEME = Regex("^[A-Za-z][A-Za-z0-9+.-]*$")
        private const val UNRESERVED = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"
        private const val SUB_DELIMS = "!$&'()*+,;="
        private const val SEGMENT = "$UNRESERVED!$'()*+,;=:@"
        private const val QUERY = "$UNRESERVED!$'()*,;:@/?"
        private const val FRAGMENT = "$UNRESERVED$SUB_DELIMS:@/?"
        private const val ALLOWED = "$UNRESERVED$SUB_DELIMS:/?#@%"

        fun parse(input: String, onboarded: Boolean? = null): AppLink? {
            if (input.any { it !in ALLOWED }) return null
            val match = URI.matchEntire(input) ?: return null
            val schemeGroup = match.groups[1]
            val rawPath = match.groupValues[3]
            val authority = match.groups[2]?.value
            val rawQuery = match.groups[4]?.value
            val rawFragment = match.groups[5]?.value
            if (schemeGroup != null && !SCHEME.matches(schemeGroup.value)) return null
            if (authority != null && (authority.contains('@') || authority.contains(':'))) return null
            if (rawFragment?.contains('#') == true) return null

            var parts = rawPath.split('/').filter { it.isNotEmpty() }
            val scheme = schemeGroup?.value?.lowercase()
            val web = scheme == "https"
            when {
                scheme == "https" -> if (authority?.lowercase() !in WEB_HOSTS) return null
                scheme in APP_SCHEMES -> if (!authority.isNullOrEmpty()) parts = listOf(authority) + parts
                scheme == null -> if (!input.startsWith("/") || input.startsWith("//")) return null
                else -> return null
            }

            val decoded = parts.map { decode(it) ?: return null }
            var route = decoded
            if (route.firstOrNull() == "(app)") route = route.drop(1)
            if (route.firstOrNull() == "(tabs)") route = route.drop(1)

            var keepParameters = true
            val first = route.firstOrNull()
            val path = when {
                first != null && first in RETIRED -> {
                    keepParameters = false
                    listOf("home")
                }
                route.isEmpty() -> listOf("map")
                route.size == 1 && first in TABS -> listOf(first!!.substring(1, first.length - 1))
                route == listOf("auth", "callback") -> {
                    keepParameters = false
                    listOf("sign-in")
                }
                !web && authority == "expo-sharing" -> {
                    keepParameters = false
                    listOf(if (onboarded == false) "onboarding" else "share")
                }
                route.size == 2 && (first == "l" || (web && first == "passport")) -> {
                    keepParameters = false
                    listOf(if (first == "l") "list-invite" else "passport-invite", route[1])
                }
                else -> route
            }
            val query = queryItems(rawQuery) ?: return null
            val fragment = rawFragment?.let { decode(it) ?: return null }
            return AppLink(
                path = path,
                query = if (keepParameters) query else emptyList(),
                fragment = if (keepParameters) fragment else null,
            )
        }

        private fun queryItems(raw: String?): List<QueryItem>? {
            if (raw.isNullOrEmpty()) return emptyList()
            return raw.split('&').map { pair ->
                val equals = pair.indexOf('=')
                val name = if (equals < 0) pair else pair.substring(0, equals)
                val value = if (equals < 0) null else pair.substring(equals + 1)
                QueryItem(decode(name) ?: return null, value?.let { decode(it) ?: return null })
            }
        }

        private fun decode(text: String): String? {
            if ('%' !in text) return text
            val bytes = ByteArrayOutputStream()
            var index = 0
            while (index < text.length) {
                val char = text[index]
                if (char == '%') {
                    if (index + 2 >= text.length) return null
                    val high = text[index + 1].digitToIntOrNull(16) ?: return null
                    val low = text[index + 2].digitToIntOrNull(16) ?: return null
                    bytes.write(high * 16 + low)
                    index += 3
                } else {
                    bytes.write(char.code)
                    index += 1
                }
            }
            return try {
                Charsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(bytes.toByteArray()))
                    .toString()
            } catch (_: CharacterCodingException) {
                null
            }
        }

        internal fun encode(text: String, allowed: String = UNRESERVED): String = buildString {
            for (byte in text.toByteArray(Charsets.UTF_8)) {
                val char = (byte.toInt() and 0xFF).toChar()
                if (char.code < 0x80 && char in allowed) append(char) else append("%%%02X".format(byte.toInt() and 0xFF))
            }
        }
    }
}

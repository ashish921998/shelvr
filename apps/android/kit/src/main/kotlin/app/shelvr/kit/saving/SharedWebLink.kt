package app.shelvr.kit.saving

object SharedWebLink {
    private val schemeLink = Regex("""(?i)\bhttps?://[^\s<>"]+""")
    private val bareLink = Regex("""(?i)(?<![\p{L}\p{N}@._/-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}(?:[/?#][^\s<>"]*)?""")

    fun explicit(text: String): String? {
        val separator = text.indexOf("://")
        if (separator <= 0) return null
        val scheme = text.substring(0, separator).lowercase()
        if (scheme != "https" && scheme != "http") return null
        if (text.any { it.isWhitespace() || it == '<' || it == '>' || it == '"' }) return null
        val rest = text.substring(separator + 3)
        val authority = rest.substring(0, rest.indexOfAny(charArrayOf('/', '?', '#')).let { if (it < 0) rest.length else it })
        val host = authority.substringAfterLast('@').let { hostPort ->
            if (hostPort.startsWith("[")) hostPort.substringBefore(']') + "]" else hostPort.substringBefore(':')
        }
        return if (host.isEmpty()) null else text
    }

    fun first(text: String, requiringScheme: Boolean = false, explicitLinks: List<String> = emptyList()): String? {
        val match = candidates(text, requiringScheme).firstOrNull() ?: return null
        val link = trimPunctuation(match.second)
        val rest = text.substring(match.first)
        explicitLinks.filter { it.startsWith(link) && rest.startsWith(it) }.maxByOrNull { it.length }?.let { return it }
        return explicit(link)
    }

    private fun candidates(text: String, requiringScheme: Boolean): List<Pair<Int, String>> {
        val found = schemeLink.findAll(text).map { it.range.first to it.value }.toMutableList()
        if (!requiringScheme) {
            val covered = found.map { it.first until it.first + it.second.length }
            bareLink.findAll(text)
                .filter { bare -> covered.none { bare.range.first in it } }
                .forEach { found += it.range.first to "http://" + it.value }
        }
        return found.filter { explicit(trimPunctuation(it.second)) != null }.sortedBy { it.first }
    }

    private fun trimPunctuation(value: String): String {
        var link = value
        while (link.isNotEmpty()) {
            val last = link.last()
            if (last in ".,;:!?'") {
                link = link.dropLast(1)
            } else if (last == ')' || last == ']') {
                val open = if (last == ')') '(' else '['
                if (link.count { it == last } > link.count { it == open }) link = link.dropLast(1) else break
            } else {
                break
            }
        }
        return link
    }
}

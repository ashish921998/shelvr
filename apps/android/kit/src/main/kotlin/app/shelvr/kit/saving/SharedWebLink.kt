package app.shelvr.kit.saving

object SharedWebLink {
    private val schemeLink = Regex("""(?i)\bhttps?://[^\s<>"]+""")
    private val bareLink = Regex("""(?i)(?<![\p{L}\p{N}@._/-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}(?::\d+)?(?:[/?#][^\s<>"]*)?""")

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
                .filter { bare -> covered.none { bare.range.first in it } && !partOfEmail(text, bare.range.last + 1) && plausibleBareLink(bare.value) }
                .forEach { found += it.range.first to "http://" + it.value }
        }
        return found.filter { explicit(trimPunctuation(it.second)) != null }.sortedBy { it.first }
    }

    private fun partOfEmail(text: String, from: Int): Boolean =
        text.substring(from).dropWhile { it.isLetterOrDigit() || it in "._%+-" }.startsWith('@')

    private fun plausibleBareLink(value: String): Boolean {
        val trimmed = trimPunctuation(value)
        val authority = trimmed.substringBefore('/').substringBefore('?').substringBefore('#')
        if (authority.substringAfter(':', "").length > 5) return false
        if (authority != trimmed || authority.startsWith("www.", ignoreCase = true)) return true
        return authority.substringBefore(':').substringAfterLast('.').lowercase() in COMMON_TLDS
    }

    private val COMMON_TLDS = setOf(
        "com", "org", "net", "io", "app", "co", "me", "ly", "to", "tv", "fm", "gg", "ai", "dev", "info", "biz",
        "edu", "gov", "us", "uk", "ca", "au", "nz", "in", "de", "fr", "es", "it", "nl", "be", "ch", "at", "se", "no",
        "dk", "fi", "pl", "pt", "ie", "jp", "kr", "cn", "tw", "hk", "sg", "th", "vn", "id", "my", "ph", "br", "mx",
        "ar", "cl", "pe", "eu", "ru", "tr", "ae", "za", "il", "gr", "cz", "hu", "ro", "lt", "lv", "ee", "is", "page",
        "site", "shop", "store", "online", "blog", "news", "travel", "restaurant", "cafe", "bar", "menu", "london",
        "nyc", "paris", "berlin", "tokyo",
    )

    private fun trimPunctuation(value: String): String {
        var unmatchedParens = value.count { it == ')' } - value.count { it == '(' }
        var unmatchedBrackets = value.count { it == ']' } - value.count { it == '[' }
        var end = value.length
        while (end > 0) {
            when (value[end - 1]) {
                in ".,;:!?'" -> end--
                ')' -> if (unmatchedParens > 0) { unmatchedParens--; end-- } else break
                ']' -> if (unmatchedBrackets > 0) { unmatchedBrackets--; end-- } else break
                else -> break
            }
        }
        return value.substring(0, end)
    }
}

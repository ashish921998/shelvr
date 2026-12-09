package app.shelvr.kit.push

object PushLocale {
    val SUPPORTED = listOf("en", "de", "es", "es-MX", "fr", "fr-CA", "ja", "ko", "pt-BR")

    fun resolve(languageTags: List<String>): String {
        for (tag in languageTags) {
            val base = tag.replace('_', '-').split(Regex("-[uUxX]-")).first()
            val language = base.substringBefore('-')
            val exact = SUPPORTED.firstOrNull { it.equals(base, ignoreCase = true) }
                ?: SUPPORTED.firstOrNull { it.equals(language, ignoreCase = true) }
            if (exact != null) return exact
            SUPPORTED.firstOrNull { it.lowercase().startsWith("${language.lowercase()}-") }?.let { return it }
        }
        return "en"
    }
}

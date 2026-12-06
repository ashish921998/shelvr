package app.shelvr.kit.platform.copy

object CopyTemplate {
    private val TOKEN = Regex("(?:%\\{|\\{\\{)([A-Za-z0-9_]+)\\}\\}?")

    fun fill(template: String, values: Map<String, String>, locale: String): String =
        TOKEN.replace(template) { match ->
            val name = match.groupValues[1]
            if (name == "locale") locale else values[name] ?: match.value
        }
}

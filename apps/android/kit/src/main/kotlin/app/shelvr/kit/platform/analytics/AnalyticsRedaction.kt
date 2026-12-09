package app.shelvr.kit.platform.analytics

object AnalyticsRedaction {
    private val SAFE_TYPE = Regex("[A-Za-z][A-Za-z0-9]{0,60}")

    fun properties(input: Map<String, Any?>, event: String): Map<String, Any?> {
        val safe = input.toMutableMap()
        if (event == AnalyticsEvent.APPLICATION_OPENED) safe.remove("url")
        if (event != "\$exception") return safe
        safe.remove("\$exception_message")
        val chain = safe["\$exception_list"] as? List<*> ?: return safe
        safe["\$exception_list"] = chain.map { item ->
            val entry = (item as? Map<*, *>)?.entries?.associate { it.key.toString() to it.value }?.toMutableMap()
                ?: return@map item
            val type = entry["type"] as? String ?: "Error"
            val safeType = if (SAFE_TYPE.matches(type)) type else "Error"
            entry["type"] = safeType
            entry["value"] = safeType
            (entry["mechanism"] as? Map<*, *>)?.let { mechanism ->
                entry["mechanism"] = mechanism.entries.associate { it.key.toString() to it.value } - "meta"
            }
            entry
        }
        return safe
    }
}

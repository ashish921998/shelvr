package app.shelvr.kit.account

enum class Appearance(val key: String) {
    SYSTEM("system"),
    LIGHT("light"),
    WARM_DARK("warmDark"),
    ;

    fun dark(systemDark: Boolean): Boolean = when (this) {
        SYSTEM -> systemDark
        LIGHT -> false
        WARM_DARK -> true
    }

    companion object {
        fun stored(key: String?): Appearance =
            if (key == "neutralDark") WARM_DARK else entries.firstOrNull { it.key == key } ?: SYSTEM
    }
}

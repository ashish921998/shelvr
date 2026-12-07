package app.shelvr.kit.map

enum class PlaceKind(val raw: String) {
    FOOD("food"),
    COFFEE("coffee"),
    DESSERT("dessert"),
    DRINKS("drinks"),
    DATE_NIGHT("dateNight"),
    ACTIVITIES("activities"),
    SHOPPING("shopping"),
    STAY("stay"),
    ;

    companion object {
        fun of(raw: String): PlaceKind? = entries.firstOrNull { it.raw == raw }

        fun parse(raws: List<String>): List<PlaceKind> = raws.mapNotNull(::of)
    }
}

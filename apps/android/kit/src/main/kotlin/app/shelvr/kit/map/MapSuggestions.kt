package app.shelvr.kit.map

import app.shelvr.kit.passport.PassportSection

fun MapPlace.Companion.suggestions(saved: List<MapPlace>, visits: List<MapVisit>, city: String?, limit: Int = 3): List<MapPlace> {
    val cityKey = PassportSection.cityKey(city)
    if (cityKey.isEmpty()) return emptyList()
    val local = saved.filter { PassportSection.cityKey(it.city) == cityKey }
    val visited = MapVisit.visitedIds(visits, saved)
    val appleIds = mutableSetOf<String>()
    val names = mutableMapOf<String, Boolean>()
    return (local.filter { it.id !in visited } + local.filter { it.id in visited }).filter { place ->
        val name = Text.key(place.name)
        val appleId = place.appleId
        if (appleId != null) {
            if (appleId in appleIds || names[name] == true) return@filter false
            appleIds += appleId
        } else if (name in names) {
            return@filter false
        }
        names[name] = names[name] == true || appleId == null
        true
    }.take(limit)
}

package app.shelvr.kit.map

enum class WentFilter { ALL, WANT, WENT }

data class MapFilters(
    val went: WentFilter = WentFilter.ALL,
    val kinds: Set<PlaceKind> = emptySet(),
    val search: String = "",
) {
    val hasSearch: Boolean get() = search.isNotBlank()
    val isActive: Boolean get() = went != WentFilter.ALL || kinds.isNotEmpty() || hasSearch
    val activeCount: Int get() = kinds.size + if (went == WentFilter.ALL) 0 else 1
}

class MapScene(
    saved: List<MapPlace>?,
    discover: List<MapPlace>,
    visits: List<MapVisit>,
    filters: MapFilters,
    catalog: List<MapPlace> = emptyList(),
) {
    val filters: MapFilters
    val visible: List<MapPlace>
    val chips: List<PlaceKind>
    val chipCounts: Map<PlaceKind, Int>
    val visited: Set<String>
    val opening: List<MapPlace>?

    val showsWentSwitch: Boolean get() = visited.isNotEmpty()

    init {
        val own = saved.orEmpty()
        val visitedIds = MapVisit.visitedIds(visits, own)
        val effective = if (visitedIds.isEmpty()) filters.copy(went = WentFilter.ALL) else filters
        val allPlaces = effective.went == WentFilter.ALL
        val entries = MapPlace.combined(own, if (allPlaces) discover else emptyList())
        val scoped = entries.filter { allPlaces || (it.id in visitedIds) == (effective.went == WentFilter.WENT) }
        val matching = MapPlace.search(scoped, if (allPlaces) catalog else emptyList(), effective.search)
        val shown = matching.filter { place -> effective.kinds.isEmpty() || place.kinds.any { it in effective.kinds } }

        this.filters = effective
        this.visited = visitedIds
        this.visible = shown
        this.chips = filterKinds(matching, effective.kinds)
        this.chipCounts = matching.flatMap { it.kinds.toSet() }.groupingBy { it }.eachCount()
        this.opening = saved?.let {
            if (effective.isActive) shown.ifEmpty { null } else busiestCity(it.ifEmpty { discover })
        }
    }

    private companion object {
        val CHIP_ORDER = listOf(
            PlaceKind.FOOD, PlaceKind.COFFEE, PlaceKind.ACTIVITIES, PlaceKind.DRINKS, PlaceKind.DESSERT, PlaceKind.SHOPPING,
        )

        fun filterKinds(entries: List<MapPlace>, selected: Set<PlaceKind>): List<PlaceKind> {
            val available = entries.flatMap { it.kinds }.toSet() + selected
            return CHIP_ORDER.filter { it in available }
        }

        fun busiestCity(anchors: List<MapPlace>): List<MapPlace>? {
            if (anchors.isEmpty()) return null
            val groups = anchors.groupBy { it.city.orEmpty().lowercase() }
            val city = anchors.mapNotNull { it.city?.lowercase() }.filter { it.isNotEmpty() }
                .maxByOrNull { groups[it].orEmpty().size }
            return city?.let { groups[it] } ?: anchors
        }
    }
}

package app.shelvr.save.map

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.shelvr.kit.map.AreaPlaces
import app.shelvr.kit.map.CatalogPlaces
import app.shelvr.kit.map.DiscoverBox
import app.shelvr.kit.map.MapFilters
import app.shelvr.kit.map.MapPlace
import app.shelvr.kit.map.MapRows
import app.shelvr.kit.map.MapScene
import app.shelvr.kit.map.MapVisit
import app.shelvr.kit.map.PlaceKind
import app.shelvr.kit.map.WentFilter
import app.shelvr.save.ShelvrApplication
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.runningFold
import kotlinx.coroutines.flow.runningReduce
import kotlinx.coroutines.flow.shareIn
import kotlinx.coroutines.flow.stateIn
import kotlinx.serialization.json.JsonElement

sealed interface Feed<out T> {
    data object Loading : Feed<Nothing>

    data class Loaded<T>(val value: T) : Feed<T>

    data object Failed : Feed<Nothing>
}

data class AreaFeed(val box: DiscoverBox, val places: List<MapPlace>, val complete: Boolean?, val failed: Boolean, val loaded: Boolean)

data class CatalogFeed(val query: String?, val feed: Feed<CatalogPlaces>)

data class MapUiState(
    val requested: MapFilters,
    val scene: MapScene,
    val saved: List<MapPlace>?,
    val discover: List<MapPlace>,
    val complete: Boolean?,
    val discoverLoaded: Boolean,
    val failed: Boolean,
    val discoverFailed: Boolean,
    val catalogLoading: Boolean,
    val searchFailed: Boolean,
    val includesOverture: Boolean,
)

@OptIn(ExperimentalCoroutinesApi::class)
class MapViewModel(application: Application, private val handle: SavedStateHandle) : AndroidViewModel(application) {
    private val client = (application as ShelvrApplication).client
    private val retry = MutableStateFlow(0)
    private val area = MutableStateFlow(DiscoverBox.WORLD)
    private val _filters = MutableStateFlow(
        MapFilters(
            went = WentFilter.entries.firstOrNull { it.name == handle.get<String>(WENT) } ?: WentFilter.ALL,
            kinds = handle.get<ArrayList<String>>(KINDS).orEmpty().mapNotNull(PlaceKind::of).toSet(),
            search = handle.get<String>(SEARCH).orEmpty(),
        ),
    )

    val filters: StateFlow<MapFilters> = _filters.asStateFlow()
    val searching: StateFlow<Boolean> = handle.getStateFlow(SEARCHING, false)

    private inline fun <T> feed(name: String, args: Map<String, Any?>?, crossinline decode: (JsonElement) -> T): Flow<Feed<T>> =
        retry.flatMapLatest {
            client.subscribe<JsonElement>(name, args)
                .map { result -> result.mapCatching { decode(it) }.fold({ Feed.Loaded(it) }, { Feed.Failed }) }
                .onStart { emit(Feed.Loading) }
                .catch { emit(Feed.Failed) }
        }

    private val saved = feed(MapRows.SAVED_PLACES, null, MapRows::saved).keepLoaded()
        .shareIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), replay = 1)
    private val visits = feed(MapRows.VISITS, null, MapRows::visits).keepLoaded()
        .shareIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), replay = 1)

    private fun <T> Flow<Feed<T>>.keepLoaded(): Flow<Feed<T>> =
        runningReduce { last, next -> if (next == Feed.Loading && last is Feed.Loaded) last else next }

    private fun catalogQuery(filters: MapFilters, saved: Feed<List<MapPlace>>, visits: Feed<List<MapVisit>>): String? {
        val visited = if (saved is Feed.Loaded && visits is Feed.Loaded) MapVisit.visitedIds(visits.value, saved.value) else null
        return MapRows.catalogQuery(filters, visited)
    }

    private val discover: Flow<AreaFeed> = area
        .flatMapLatest { box -> feed(MapRows.DISCOVER_IN_AREA, MapRows.areaArgs(box), MapRows::area).map { box to it } }
        .runningFold(AreaFeed(DiscoverBox.WORLD, emptyList(), null, failed = false, loaded = false)) { last, (box, feed) ->
            when (feed) {
                Feed.Loading -> last.copy(box = box, complete = null, failed = false)
                Feed.Failed -> last.copy(box = box, complete = null, failed = true)
                is Feed.Loaded<AreaPlaces> -> AreaFeed(box, feed.value.places, feed.value.complete, failed = false, loaded = true)
            }
        }

    private val catalog: Flow<CatalogFeed> = combine(_filters, saved, visits) { filters, saved, visits -> catalogQuery(filters, saved, visits) }
        .distinctUntilChanged()
        .flatMapLatest { query ->
            if (query == null) {
                flowOf(CatalogFeed(null, Feed.Loading))
            } else {
                flow<Feed<CatalogPlaces>> {
                    emit(Feed.Loading)
                    delay(MapRows.CATALOG_DEBOUNCE_MS)
                    emitAll(feed(MapRows.SEARCH_CATALOG, MapRows.catalogArgs(query), MapRows::catalog))
                }.map { CatalogFeed(query, it) }
            }
        }

    val state: StateFlow<MapUiState?> = combine(saved, visits, discover, _filters, catalog) { saved, visits, area, filters, catalog ->
        val own = (saved as? Feed.Loaded)?.value
        val marks = (visits as? Feed.Loaded)?.value.orEmpty()
        val query = catalogQuery(filters, saved, visits)
        val search = catalog.feed.takeIf { query != null && catalog.query == query }
        val results = (search as? Feed.Loaded)?.value
        val scene = MapScene(own, area.places, marks, filters, results?.places.orEmpty())
        MapUiState(
            requested = filters,
            scene = scene,
            saved = own,
            discover = area.places,
            complete = area.complete,
            discoverLoaded = area.loaded,
            failed = saved == Feed.Failed || visits == Feed.Failed || area.failed || search == Feed.Failed,
            discoverFailed = area.failed,
            catalogLoading = (filters.hasSearch && (saved == Feed.Loading || visits == Feed.Loading)) ||
                (query != null && (search == null || search == Feed.Loading)),
            searchFailed = saved == Feed.Failed || visits == Feed.Failed || search == Feed.Failed,
            includesOverture = results?.includesOverture == true,
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    fun showArea(box: DiscoverBox) {
        area.value = box
    }

    fun setFilters(next: MapFilters) {
        _filters.value = next
        handle[SEARCH] = next.search
        handle[WENT] = next.went.name
        handle[KINDS] = ArrayList(next.kinds.map { it.raw })
    }

    fun setSearching(on: Boolean) {
        handle[SEARCHING] = on
    }

    private companion object {
        const val SEARCH = "search"
        const val SEARCHING = "searching"
        const val WENT = "went"
        const val KINDS = "kinds"
    }

    fun retry() {
        retry.value += 1
    }
}


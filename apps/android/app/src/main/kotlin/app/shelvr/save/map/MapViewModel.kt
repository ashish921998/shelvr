package app.shelvr.save.map

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.shelvr.kit.map.AreaPlaces
import app.shelvr.kit.map.DiscoverBox
import app.shelvr.kit.map.MapFilters
import app.shelvr.kit.map.MapPlace
import app.shelvr.kit.map.MapRows
import app.shelvr.kit.map.MapScene
import app.shelvr.save.ShelvrApplication
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.runningFold
import kotlinx.coroutines.flow.stateIn
import kotlinx.serialization.json.JsonElement

sealed interface Feed<out T> {
    data object Loading : Feed<Nothing>

    data class Loaded<T>(val value: T) : Feed<T>

    data object Failed : Feed<Nothing>
}

data class AreaFeed(val box: DiscoverBox, val places: List<MapPlace>, val complete: Boolean?, val failed: Boolean, val loaded: Boolean)

data class MapUiState(
    val requested: MapFilters,
    val scene: MapScene,
    val saved: List<MapPlace>?,
    val discover: List<MapPlace>,
    val complete: Boolean?,
    val discoverLoaded: Boolean,
    val failed: Boolean,
    val discoverFailed: Boolean,
)

@OptIn(ExperimentalCoroutinesApi::class)
class MapViewModel(application: Application) : AndroidViewModel(application) {
    private val client = (application as ShelvrApplication).client
    private val retry = MutableStateFlow(0)
    private val area = MutableStateFlow(DiscoverBox.WORLD)
    private val _filters = MutableStateFlow(MapFilters())

    val filters: StateFlow<MapFilters> = _filters.asStateFlow()

    private inline fun <T> feed(name: String, args: Map<String, Any?>?, crossinline decode: (JsonElement) -> T): Flow<Feed<T>> =
        retry.flatMapLatest {
            client.subscribe<JsonElement>(name, args)
                .map { result -> result.mapCatching { decode(it) }.fold({ Feed.Loaded(it) }, { Feed.Failed }) }
                .onStart { emit(Feed.Loading) }
                .catch { emit(Feed.Failed) }
        }

    private val saved = feed(MapRows.SAVED_PLACES, null, MapRows::saved)
    private val visits = feed(MapRows.VISITS, null, MapRows::visits)

    private val discover: Flow<AreaFeed> = area
        .flatMapLatest { box -> feed(MapRows.DISCOVER_IN_AREA, MapRows.areaArgs(box), MapRows::area).map { box to it } }
        .runningFold(AreaFeed(DiscoverBox.WORLD, emptyList(), null, failed = false, loaded = false)) { last, (box, feed) ->
            when (feed) {
                Feed.Loading -> last.copy(box = box, complete = null, failed = false)
                Feed.Failed -> last.copy(box = box, complete = null, failed = true)
                is Feed.Loaded<AreaPlaces> -> AreaFeed(box, feed.value.places, feed.value.complete, failed = false, loaded = true)
            }
        }

    val state: StateFlow<MapUiState?> = combine(saved, visits, discover, _filters) { saved, visits, area, filters ->
        val own = (saved as? Feed.Loaded)?.value
        val marks = (visits as? Feed.Loaded)?.value.orEmpty()
        MapUiState(
            requested = filters,
            scene = MapScene(own, area.places, marks, filters),
            saved = own,
            discover = area.places,
            complete = area.complete,
            discoverLoaded = area.loaded,
            failed = saved == Feed.Failed || visits == Feed.Failed || area.failed,
            discoverFailed = area.failed,
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    fun showArea(box: DiscoverBox) {
        area.value = box
    }

    fun setFilters(next: MapFilters) {
        _filters.value = next
    }

    fun retry() {
        retry.value += 1
    }
}


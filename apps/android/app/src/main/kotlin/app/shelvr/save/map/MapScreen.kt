package app.shelvr.save.map

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.ReportDrawnWhen
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.shelvr.kit.map.DiscoverBox
import app.shelvr.kit.map.MapBounds
import app.shelvr.kit.map.MapFilters
import app.shelvr.kit.map.MapPinDensity
import app.shelvr.kit.map.MapPlace
import app.shelvr.kit.map.MapScene
import app.shelvr.kit.map.MapViewport
import app.shelvr.kit.map.PlaceKind
import app.shelvr.kit.map.WentFilter
import app.shelvr.save.R
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.copy
import com.google.android.gms.maps.CameraUpdate
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.android.gms.maps.model.LatLngBounds
import com.google.android.gms.maps.model.MapStyleOptions
import com.google.maps.android.clustering.algo.NonHierarchicalDistanceBasedAlgorithm
import com.google.maps.android.compose.CameraMoveStartedReason
import com.google.maps.android.compose.CameraPositionState
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapProperties
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.MapsComposeExperimentalApi
import com.google.maps.android.clustering.view.DefaultClusterRenderer
import com.google.maps.android.compose.clustering.Clustering
import com.google.maps.android.compose.clustering.rememberClusterManager
import com.google.maps.android.compose.clustering.rememberClusterRenderer
import com.google.maps.android.compose.rememberCameraPositionState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private class MapCamera(val state: CameraPositionState, private val scope: CoroutineScope) {
    private var job: Job? = null
    var padding: Int = 0

    fun cancel() {
        job?.cancel()
        job = null
    }

    fun fit(places: List<MapPlace>, animated: Boolean) {
        val bounds = MapBounds.around(places) ?: return
        val update = CameraUpdateFactory.newLatLngBounds(
            LatLngBounds(LatLng(bounds.south, bounds.west), LatLng(bounds.north, bounds.east)),
            padding,
        )
        go(update, animated)
    }

    private fun go(update: CameraUpdate, animated: Boolean) {
        cancel()
        job = scope.launch {
            runCatching { if (animated) state.animate(update) else state.move(update) }
        }
    }
}

private const val OVERTURE_ATTRIBUTION = "https://docs.overturemaps.org/attribution/"
private const val SEARCH_RESULTS = 5

private val HIDE_POINTS_OF_INTEREST = MapStyleOptions("""[{"featureType":"poi","stylers":[{"visibility":"off"}]}]""")

@OptIn(MapsComposeExperimentalApi::class)
@Composable
fun MapScreen(userId: String, onCityInView: (String?) -> Unit, open: (String) -> Unit, actions: @Composable RowScope.() -> Unit) {
    val model: MapViewModel = viewModel(key = "map:$userId")
    val state by model.state.collectAsStateWithLifecycle()
    val filters by model.filters.collectAsStateWithLifecycle()
    val searching by model.searching.collectAsStateWithLifecycle()
    val density = LocalDensity.current
    val cameraState = rememberCameraPositionState { position = CameraPosition.fromLatLngZoom(LatLng(30.0, 0.0), 1.5f) }
    val scope = rememberCoroutineScope()
    val camera = remember(cameraState) { MapCamera(cameraState, scope) }
    camera.padding = with(density) { 48.dp.roundToPx() }

    var mapLoaded by remember { mutableStateOf(false) }
    ReportDrawnWhen { mapLoaded }
    var opened by rememberSaveable { mutableStateOf(false) }
    var reported by rememberSaveable { mutableStateOf(false) }
    val context = LocalContext.current
    var widthDp by remember { mutableStateOf(0f) }
    var heightDp by remember { mutableStateOf(0f) }
    var topHeight by remember { mutableStateOf(0.dp) }
    var bottomHeight by remember { mutableStateOf(0.dp) }
    var idle by remember { mutableStateOf<Idle?>(null) }
    var placeId by rememberSaveable { mutableStateOf<String?>(null) }
    var placeAppleId by rememberSaveable { mutableStateOf<String?>(null) }
    var placeHeld by remember { mutableStateOf<MapPlace?>(null) }
    var cluster by remember { mutableStateOf<List<MapPlace>?>(null) }
    var pendingFilterFit by rememberSaveable { mutableStateOf(false) }
    var catalogRefit by rememberSaveable { mutableStateOf(false) }
    var resultsOpen by rememberSaveable { mutableStateOf(true) }

    val current = state
    val scene = current?.scene

    val savedPlaces = current?.saved
    val settled = savedPlaces != null && current != null && (current.discoverLoaded || current.discoverFailed)
    LaunchedEffect(settled) {
        if (!settled || reported || savedPlaces == null || current == null) return@LaunchedEffect
        reported = true
        val located = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        Analytics.capture(
            "map_opened",
            mapOf(
                "count" to savedPlaces.size,
                "discover" to current.discover.size,
                "located" to located,
                "opening" to if (savedPlaces.isEmpty()) "default" else "fit",
            ),
        )
    }

    LaunchedEffect(cameraState) {
        while (cameraState.projection == null) delay(100)
        mapLoaded = true
    }

    LaunchedEffect(mapLoaded, scene?.opening, widthDp) {
        val opening = scene?.opening
        if (!opened && mapLoaded && widthDp > 0f && opening != null) {
            opened = true
            camera.fit(opening, animated = false)
        }
    }

    LaunchedEffect(cameraState.isMoving) {
        if (cameraState.isMoving && cameraState.cameraMoveStartedReason == CameraMoveStartedReason.GESTURE) {
            opened = true
            pendingFilterFit = false
            catalogRefit = false
            camera.cancel()
        }
    }

    LaunchedEffect(cameraState.isMoving, cameraState.position, mapLoaded, widthDp, heightDp) {
        if (cameraState.isMoving || !mapLoaded || widthDp <= 0f) return@LaunchedEffect
        val position = cameraState.position
        val region = cameraState.projection?.visibleRegion?.latLngBounds ?: return@LaunchedEffect
        val latitudeDelta = region.northeast.latitude - region.southwest.latitude
        val longitudeDelta = (region.northeast.longitude - region.southwest.longitude).let { if (it < 0) it + 360 else it }
        DiscoverBox.visible(
            latitude = position.target.latitude,
            longitude = position.target.longitude,
            zoom = position.zoom.toDouble(),
            width = widthDp.toDouble(),
            height = heightDp.toDouble(),
            tilt = position.tilt.toDouble(),
            latitudeDelta = latitudeDelta,
            longitudeDelta = longitudeDelta,
        )?.let(model::showArea)
        val metersPerDp = MapPinDensity.metersPerDp(position.target.latitude, position.zoom.toDouble())
        val wasCompact = idle?.compact ?: true
        idle = Idle(
            viewport = MapViewport(position.target.latitude, position.target.longitude, position.zoom.toDouble()),
            bounds = region,
            compact = if (wasCompact) metersPerDp > 8 else metersPerDp >= 10,
        )
    }

    LaunchedEffect(pendingFilterFit, catalogRefit, current, idle != null) {
        if (current == null || current.requested != filters || current.searchFailed) return@LaunchedEffect
        val bounds = idle?.bounds ?: return@LaunchedEffect
        if (pendingFilterFit) {
            pendingFilterFit = false
            catalogRefit = current.catalogLoading
        } else if (catalogRefit && !current.catalogLoading) {
            catalogRefit = false
        } else {
            return@LaunchedEffect
        }
        val visible = current.scene.visible
        if (opened && visible.isNotEmpty() && visible.none { bounds.contains(LatLng(it.lat, it.lng)) }) {
            camera.fit(visible, animated = true)
        }
    }

    fun applyFilters(next: MapFilters) {
        if (next == filters) return
        model.setFilters(next)
        pendingFilterFit = true
        catalogRefit = false
        resultsOpen = true
    }

    fun pick(place: MapPlace) {
        Analytics.capture("map_place_opened", mapOf("card" to true, "source" to if (place.isSaved) "own" else "discover"))
        camera.cancel()
        pendingFilterFit = false
        catalogRefit = false
        cluster = null
        placeHeld = place
        placeId = place.id
        placeAppleId = place.appleId
    }

    fun closeSearch() {
        model.setSearching(false)
        applyFilters(filters.copy(search = ""))
    }

    BackHandler(enabled = searching, onBack = ::closeSearch)

    val pins = remember(scene, idle) { pinsFor(scene, idle) }
    val city = idle?.viewport?.city(current?.saved.orEmpty())
    LaunchedEffect(city) { onCityInView(city) }

    Box(
        Modifier.fillMaxSize().testTag("map").onSizeChanged {
            with(density) {
                widthDp = it.width.toDp().value
                heightDp = it.height.toDp().value
            }
        },
    ) {
        GoogleMap(
            modifier = Modifier.fillMaxSize(),
            cameraPositionState = cameraState,
            properties = MapProperties(mapStyleOptions = HIDE_POINTS_OF_INTEREST, minZoomPreference = 1f),
            uiSettings = MapUiSettings(
                compassEnabled = false,
                mapToolbarEnabled = false,
                myLocationButtonEnabled = false,
                zoomControlsEnabled = false,
                tiltGesturesEnabled = false,
            ),
            contentPadding = PaddingValues(top = topHeight, bottom = bottomHeight),
            onMapLoaded = { mapLoaded = true },
        ) {
            PlaceClusters(
                pins = pins,
                compact = idle?.compact ?: true,
                onCluster = { places ->
                    val zoomedIn = cameraState.position.zoom >= CLUSTER_LIST_ZOOM
                    if (zoomedIn || places.distinctBy { it.lat to it.lng }.size == 1) {
                        cluster = places
                    } else {
                        opened = true
                        camera.fit(places, animated = true)
                    }
                },
                onPin = { pick(it) },
            )
        }
        if (mapLoaded) Box(Modifier.matchParentSize().testTag("map_ready"))

        Column(
            Modifier.align(Alignment.TopCenter).fillMaxWidth()
                .onSizeChanged { with(density) { topHeight = it.height.toDp() } }
                .statusBarsPadding(),
        ) {
            if (searching) {
                MapSearchPanel(
                    state = current,
                    query = filters.search,
                    resultsOpen = resultsOpen,
                    onResultsOpen = { resultsOpen = it },
                    onQuery = { applyFilters(filters.copy(search = it)) },
                    onCancel = ::closeSearch,
                    onRetry = model::retry,
                    onResult = { place ->
                        Analytics.capture("map_search_result_opened")
                        pick(place)
                        opened = true
                        camera.fit(listOf(place), animated = true)
                    },
                )
            } else {
                MapHeader(
                    city = city,
                    overview = scene?.visible.orEmpty().filter { it.isSaved },
                    failed = current?.failed == true,
                    onCity = { open("/city/${Uri.encode(it)}") },
                    onOverview = { places ->
                        opened = true
                        camera.fit(places, animated = true)
                    },
                    onSearch = {
                        placeId = null
                        cluster = null
                        resultsOpen = true
                        model.setSearching(true)
                    },
                    onRetry = model::retry,
                    actions = actions,
                )
            }
        }

        Column(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                .onSizeChanged { with(density) { bottomHeight = it.height.toDp() } }
                .navigationBarsPadding().padding(bottom = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (current != null) MapFooter(current, filters, searching, ::applyFilters)
        }
    }

    val shownPlace = placeId?.let { id ->
        placeHeld?.takeIf { it.id == id } ?: scene?.visible?.let { visible ->
            visible.firstOrNull { it.id == id } ?: placeAppleId?.let { apple -> visible.firstOrNull { it.appleId == apple } }
        }
    }
    if (shownPlace != null) MapPlaceSheet(shownPlace, open) { placeId = null }
    cluster?.let { MapClusterSheet(it, onPick = ::pick) { cluster = null } }
}

private data class Idle(val viewport: MapViewport, val bounds: LatLngBounds, val compact: Boolean)

private const val CLUSTER_LIST_ZOOM = 17f
private const val CLUSTER_DISTANCE_DP = 36

private fun pinsFor(scene: MapScene?, idle: Idle?): List<PlacePin> {
    scene ?: return emptyList()
    val compact = idle?.compact ?: true
    val shown = if (idle != null && compact && !scene.filters.isActive) {
        MapPinDensity.forGoogleZoom(idle.viewport.zoom).representatives(scene.visible) {
            idle.bounds.contains(LatLng(it.lat, it.lng))
        }
    } else {
        scene.visible
    }
    return shown.map { PlacePin(it, it.id in scene.visited, compact) }
}

@Composable
private fun MapHeader(
    city: String?,
    overview: List<MapPlace>,
    failed: Boolean,
    onCity: (String) -> Unit,
    onOverview: (List<MapPlace>) -> Unit,
    onSearch: () -> Unit,
    onRetry: () -> Unit,
    actions: @Composable RowScope.() -> Unit,
) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 50.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) {
                if (city != null) {
                    CityTitle(city, overview, onCity, onOverview)
                } else {
                    Text(
                        stringResource(R.string.navigation_map),
                        fontSize = 30.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = (-0.75).sp,
                        color = MaterialTheme.colorScheme.onBackground,
                        modifier = Modifier.semantics { heading() }.testTag("map_wordmark"),
                    )
                }
            }
            IconButton(onClick = onSearch, modifier = Modifier.testTag("map_search_open")) {
                Icon(Icons.Filled.Search, contentDescription = stringResource(R.string.map_searchPlaceholder))
            }
            actions()
        }
        if (failed) {
            Surface(shape = CircleShape, color = MaterialTheme.colorScheme.surface, shadowElevation = 2.dp) {
                TextButton(onClick = onRetry, modifier = Modifier.heightIn(min = 44.dp).testTag("map_retry")) {
                    Text(stringResource(R.string.common_retry))
                }
            }
        }
    }
}

@Composable
private fun MapSearchPanel(
    state: MapUiState?,
    query: String,
    resultsOpen: Boolean,
    onResultsOpen: (Boolean) -> Unit,
    onQuery: (String) -> Unit,
    onCancel: () -> Unit,
    onRetry: () -> Unit,
    onResult: (MapPlace) -> Unit,
) {
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    var focusedOnce by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (!focusedOnce) {
            focusedOnce = true
            focus.requestFocus()
        }
    }
    val visible = state?.scene?.visible.orEmpty()
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 50.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            TextField(
                value = query,
                onValueChange = {
                    onResultsOpen(true)
                    onQuery(it)
                },
                placeholder = { Text(stringResource(R.string.map_searchPlaceholder)) },
                leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                singleLine = true,
                shape = CircleShape,
                colors = TextFieldDefaults.colors(
                    focusedIndicatorColor = Color.Transparent,
                    unfocusedIndicatorColor = Color.Transparent,
                    focusedContainerColor = MaterialTheme.colorScheme.surface,
                    unfocusedContainerColor = MaterialTheme.colorScheme.surface,
                ),
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { focusManager.clearFocus() }),
                modifier = Modifier.weight(1f).heightIn(min = 44.dp).focusRequester(focus)
                    .onFocusChanged { if (it.isFocused) onResultsOpen(true) }.testTag("map_search_field"),
            )
            Surface(shape = CircleShape, color = MaterialTheme.colorScheme.surface, shadowElevation = 2.dp) {
                TextButton(onClick = onCancel, modifier = Modifier.heightIn(min = 44.dp).testTag("map_search_cancel")) {
                    Text(stringResource(R.string.common_cancel))
                }
            }
        }
        if (state?.failed == true) {
            Surface(shape = CircleShape, color = MaterialTheme.colorScheme.surface, shadowElevation = 2.dp) {
                TextButton(onClick = onRetry, modifier = Modifier.heightIn(min = 44.dp).testTag("map_retry")) {
                    Text(stringResource(R.string.common_retry))
                }
            }
        }
        if (state?.includesOverture == true && visible.isNotEmpty()) {
            val uri = LocalUriHandler.current
            Surface(shape = CircleShape, color = MaterialTheme.colorScheme.surface, shadowElevation = 2.dp) {
                TextButton(onClick = { runCatching { uri.openUri(OVERTURE_ATTRIBUTION) } }, modifier = Modifier.heightIn(min = 44.dp).testTag("map_search_attribution")) {
                    Text(stringResource(R.string.map_overtureAttribution), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        if (state != null && state.scene.filters.hasSearch && resultsOpen && (visible.isNotEmpty() || !state.failed)) {
            Surface(
                shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outline),
                shadowElevation = 2.dp,
                modifier = Modifier.fillMaxWidth().testTag("map_search_results"),
            ) {
                Column(Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 6.dp)) {
                    for (place in visible.take(SEARCH_RESULTS)) {
                        SearchResult(place) {
                            focusManager.clearFocus()
                            onResultsOpen(false)
                            onResult(place)
                        }
                    }
                    if (visible.isEmpty()) {
                        if (state.catalogLoading) {
                            Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                                Text(stringResource(R.string.common_loading), fontSize = 12.sp)
                            }
                        } else {
                            Text(
                                copy(R.string.map_searchNoResults, "query" to query),
                                fontSize = 12.sp,
                                modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp).testTag("map_search_empty"),
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SearchResult(place: MapPlace, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(onClick = onClick).testTag("map_search_result"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(if (place.isSaved) BookmarkIcon else Icons.Filled.Place, contentDescription = null, modifier = Modifier.size(18.dp))
        Column {
            Text(place.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val city = place.city
            if (!place.isSaved && city != null) {
                Text(city, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun CityTitle(city: String, overview: List<MapPlace>, onCity: (String) -> Unit, onOverview: (List<MapPlace>) -> Unit) {
    val elsewhere = overview.any { place ->
        val other = place.city
        !other.isNullOrEmpty() && !other.equals(city, ignoreCase = true)
    }
    var menu by remember { mutableStateOf(false) }
    Box {
        TextButton(
            onClick = { if (elsewhere) menu = true else onCity(city) },
            contentPadding = PaddingValues(0.dp),
            modifier = Modifier.heightIn(min = 44.dp).testTag("map_city"),
        ) {
            Text(
                city,
                fontSize = 30.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.75).sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.weight(1f, fill = false).semantics { heading() },
            )
            if (elsewhere) {
                Icon(ExpandIcon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp))
            }
        }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            DropdownMenuItem(
                text = { Text(city) },
                onClick = {
                    menu = false
                    onCity(city)
                },
                modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("map_open_city"),
            )
            DropdownMenuItem(
                text = { Text(stringResource(R.string.map_showAllCities)) },
                leadingIcon = { Icon(MapIcon, contentDescription = null) },
                onClick = {
                    menu = false
                    onOverview(overview)
                },
                modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("map_show_all_cities"),
            )
        }
    }
}

@Composable
private fun MapFooter(state: MapUiState, filters: MapFilters, searching: Boolean, apply: (MapFilters) -> Unit) {
    val scene = state.scene
    if (!searching && state.complete == false && scene.filters.went == WentFilter.ALL && !state.discoverFailed) {
        Box(Modifier.fillMaxWidth().padding(horizontal = 20.dp), contentAlignment = Alignment.Center) {
            Surface(
                shape = CircleShape,
                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.94f),
                border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant),
            ) {
                Text(
                    stringResource(R.string.map_discoverZoomHint),
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp).testTag("map_zoom_hint"),
                )
            }
        }
    } else if (!searching && state.saved?.isEmpty() == true && state.complete == true && state.discover.isEmpty() && !state.failed) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            shadowElevation = 2.dp,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp).testTag("map_empty"),
        ) {
            Column(Modifier.padding(16.dp)) {
                Text(stringResource(R.string.map_emptyTitle), fontSize = 16.sp, fontWeight = FontWeight.Bold)
                Text(stringResource(R.string.map_emptyBody), fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
    FilterStrip(scene, filters, apply)
}

@Composable
private fun FilterStrip(scene: MapScene, filters: MapFilters, apply: (MapFilters) -> Unit) {
    val showClear = filters.kinds.size > 1
    if (!showClear && !scene.showsWentSwitch && scene.chips.isEmpty()) return
    val label = stringResource(R.string.map_filters)
    Row(verticalAlignment = Alignment.CenterVertically) {
        LazyRow(
            modifier = Modifier.weight(1f).semantics { contentDescription = label }.testTag("map_filters"),
            contentPadding = PaddingValues(start = 14.dp, end = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            items(scene.chips, key = { it.raw }) { kind ->
                val selected = kind in filters.kinds
                KindChip(kind, selected) {
                    if (!selected) Analytics.capture("map_filter_selected", mapOf("kind" to kind.raw))
                    apply(filters.copy(kinds = if (selected) filters.kinds - kind else filters.kinds + kind))
                }
            }
        }
        Row(Modifier.padding(end = 14.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            if (showClear) {
                ChipSurface(selected = false, onClick = { apply(filters.copy(kinds = emptySet())) }, tag = "map_clear_kinds") {
                    Icon(CloseIcon, contentDescription = null, modifier = Modifier.size(16.dp))
                    Text(stringResource(R.string.map_clearCategoryFilters), fontSize = 13.sp, fontWeight = FontWeight.Bold)
                }
            }
            if (scene.showsWentSwitch) VisitMenu(scene.filters.went) { apply(filters.copy(went = it)) }
        }
    }
}

@Composable
private fun KindChip(kind: PlaceKind, selected: Boolean, onClick: () -> Unit) {
    FilterChip(
        selected = selected,
        onClick = onClick,
        label = { Text(stringResource(kind.label), fontSize = 13.sp, fontWeight = FontWeight.Bold) },
        leadingIcon = { Icon(kind.icon, contentDescription = null, tint = MapPinPalette.color(kind), modifier = Modifier.size(16.dp)) },
        shape = CircleShape,
        colors = FilterChipDefaults.filterChipColors(
            containerColor = MaterialTheme.colorScheme.surface,
            selectedContainerColor = MaterialTheme.colorScheme.primaryContainer,
        ),
        border = FilterChipDefaults.filterChipBorder(
            enabled = true,
            selected = selected,
            borderColor = MaterialTheme.colorScheme.outlineVariant,
            selectedBorderColor = MaterialTheme.colorScheme.onBackground,
            borderWidth = 0.5.dp,
            selectedBorderWidth = 1.25.dp,
        ),
        elevation = FilterChipDefaults.filterChipElevation(elevation = 2.dp),
        modifier = Modifier.heightIn(min = 44.dp).testTag("map_kind_${kind.raw}"),
    )
}

@Composable
private fun ChipSurface(selected: Boolean, onClick: () -> Unit, tag: String, content: @Composable () -> Unit) {
    Surface(
        onClick = onClick,
        shape = CircleShape,
        color = if (selected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface,
        border = BorderStroke(if (selected) 1.25.dp else 0.5.dp, if (selected) MaterialTheme.colorScheme.onBackground else MaterialTheme.colorScheme.outlineVariant),
        shadowElevation = 2.dp,
        modifier = Modifier.heightIn(min = 32.dp).widthIn(min = 44.dp).testTag(tag),
    ) {
        Row(
            Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) { content() }
    }
}

@Composable
private fun VisitMenu(scope: WentFilter, choose: (WentFilter) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val title = stringResource(visitTitle(scope))
    val label = stringResource(R.string.map_visitStatus)
    Box {
        Box(Modifier.semantics { contentDescription = label; stateDescription = title; selected = scope != WentFilter.ALL }) {
            ChipSurface(selected = scope != WentFilter.ALL, onClick = { open = true }, tag = "map_visit_status") {
                Icon(visitIcon(scope), contentDescription = null, modifier = Modifier.size(16.dp))
                Icon(ExpandIcon, contentDescription = null, modifier = Modifier.size(14.dp))
            }
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            for (option in WentFilter.entries) {
                DropdownMenuItem(
                    text = { Text(stringResource(visitTitle(option))) },
                    leadingIcon = { Icon(if (option == scope) CheckIcon else visitIcon(option), contentDescription = null) },
                    onClick = {
                        open = false
                        choose(option)
                    },
                )
            }
        }
    }
}

private fun visitTitle(scope: WentFilter): Int = when (scope) {
    WentFilter.ALL -> R.string.map_filterAll
    WentFilter.WANT -> R.string.passport_wantToGo
    WentFilter.WENT -> R.string.passport_wentNoDate
}

private fun visitIcon(scope: WentFilter) = when (scope) {
    WentFilter.ALL -> ClockIcon
    WentFilter.WANT -> BookmarkIcon
    WentFilter.WENT -> WentIcon
}

@OptIn(MapsComposeExperimentalApi::class)
@Composable
private fun PlaceClusters(
    pins: List<PlacePin>,
    compact: Boolean,
    onCluster: (List<MapPlace>) -> Unit,
    onPin: (MapPlace) -> Unit,
) {
    val manager = rememberClusterManager<PlacePin>() ?: return
    LaunchedEffect(manager) {
        manager.algorithm = NonHierarchicalDistanceBasedAlgorithm<PlacePin>().apply {
            maxDistanceBetweenClusteredItems = CLUSTER_DISTANCE_DP
        }
    }
    val renderer = rememberClusterRenderer(
        clusterContent = { cluster -> ClusterPinView(cluster.items, compact) },
        clusterItemContent = { pin -> PlacePinView(pin) },
        clusterContentAnchor = Offset(0.5f, 0.5f),
        clusterItemContentAnchor = Offset(0.5f, 0.5f),
        clusterManager = manager,
    ) ?: return
    SideEffect {
        (renderer as? DefaultClusterRenderer<PlacePin>)?.minClusterSize = 2
        if (manager.renderer != renderer) manager.renderer = renderer
        manager.setOnClusterClickListener { cluster ->
            onCluster(cluster.items.map { it.place })
            true
        }
        manager.setOnClusterItemClickListener { pin ->
            onPin(pin.place)
            true
        }
    }
    Clustering(items = pins, clusterManager = manager)
}

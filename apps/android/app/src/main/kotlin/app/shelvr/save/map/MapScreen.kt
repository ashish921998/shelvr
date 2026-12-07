package app.shelvr.save.map

import android.net.Uri
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.ui.semantics.Role
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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

private sealed interface PinSheet {
    data class Place(val place: MapPlace) : PinSheet

    data class Cluster(val places: List<MapPlace>) : PinSheet
}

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

private val HIDE_POINTS_OF_INTEREST = MapStyleOptions("""[{"featureType":"poi","stylers":[{"visibility":"off"}]}]""")

@OptIn(MapsComposeExperimentalApi::class)
@Composable
fun MapScreen(userId: String, onCityInView: (String?) -> Unit, open: (String) -> Unit, actions: @Composable RowScope.() -> Unit) {
    val model: MapViewModel = viewModel(key = "map:$userId")
    val state by model.state.collectAsStateWithLifecycle()
    val filters by model.filters.collectAsStateWithLifecycle()
    val density = LocalDensity.current
    val cameraState = rememberCameraPositionState { position = CameraPosition.fromLatLngZoom(LatLng(30.0, 0.0), 1.5f) }
    val scope = rememberCoroutineScope()
    val camera = remember(cameraState) { MapCamera(cameraState, scope) }
    camera.padding = with(density) { 48.dp.roundToPx() }

    var mapLoaded by remember { mutableStateOf(false) }
    var opened by rememberSaveable { mutableStateOf(false) }
    var widthDp by remember { mutableStateOf(0f) }
    var heightDp by remember { mutableStateOf(0f) }
    var topHeight by remember { mutableStateOf(0.dp) }
    var bottomHeight by remember { mutableStateOf(0.dp) }
    var idle by remember { mutableStateOf<Idle?>(null) }
    var sheet by remember { mutableStateOf<PinSheet?>(null) }
    var showingFilters by rememberSaveable { mutableStateOf(false) }
    var pendingFilterFit by remember { mutableStateOf(false) }

    val current = state
    val scene = current?.scene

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

    LaunchedEffect(pendingFilterFit, current) {
        if (!pendingFilterFit || current == null || current.requested != filters) return@LaunchedEffect
        pendingFilterFit = false
        val visible = current.scene.visible
        val bounds = idle?.bounds
        if (opened && visible.isNotEmpty() && bounds != null && visible.none { bounds.contains(LatLng(it.lat, it.lng)) }) {
            camera.fit(visible, animated = true)
        }
    }

    fun applyFilters(next: MapFilters) {
        if (next == filters) return
        model.setFilters(next)
        pendingFilterFit = true
    }

    fun pick(place: MapPlace) {
        camera.cancel()
        sheet = PinSheet.Place(place)
    }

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
                        sheet = PinSheet.Cluster(places)
                    } else {
                        opened = true
                        camera.fit(places, animated = true)
                    }
                },
                onPin = { pick(it) },
            )
        }

        Column(
            Modifier.align(Alignment.TopCenter).fillMaxWidth()
                .onSizeChanged { with(density) { topHeight = it.height.toDp() } }
                .statusBarsPadding(),
        ) {
            MapHeader(
                city = city,
                overview = scene?.visible.orEmpty().filter { it.isSaved },
                failed = current?.failed == true,
                onCity = { open("/city/${Uri.encode(it)}") },
                onOverview = { places ->
                    opened = true
                    camera.fit(places, animated = true)
                },
                onRetry = model::retry,
                actions = actions,
            )
        }

        Column(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                .onSizeChanged { with(density) { bottomHeight = it.height.toDp() } }
                .navigationBarsPadding().padding(bottom = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (current != null) MapFooter(current, filters, onFilters = { sheet = null; showingFilters = true })
        }
    }

    when (val shown = sheet) {
        is PinSheet.Place -> MapPlaceSheet(shown.place, open) { sheet = null }
        is PinSheet.Cluster -> MapClusterSheet(shown.places, onPick = ::pick) { sheet = null }
        null -> Unit
    }
    if (showingFilters && scene != null) FilterSheet(scene, filters, ::applyFilters) { showingFilters = false }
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
private fun MapFooter(state: MapUiState, filters: MapFilters, onFilters: () -> Unit) {
    val scene = state.scene
    if (state.complete == false && scene.filters.went == WentFilter.ALL && !state.discoverFailed) {
        Box(Modifier.fillMaxWidth().padding(horizontal = 20.dp), contentAlignment = Alignment.Center) {
            Surface(
                shape = CircleShape,
                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.94f),
                border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outline),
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
    } else if (state.saved?.isEmpty() == true && state.complete == true && state.discover.isEmpty() && !state.failed) {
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
    if (scene.chips.isNotEmpty() || scene.showsWentSwitch || filters.kinds.isNotEmpty()) {
        val count = scene.filters.activeCount
        val label = stringResource(R.string.map_filters)
        Box(Modifier.fillMaxWidth().padding(end = 14.dp), contentAlignment = Alignment.CenterEnd) {
            BadgedBox(badge = { if (count > 0) Badge(containerColor = MaterialTheme.colorScheme.primary) { Text(count.toString()) } }) {
                Surface(
                    onClick = onFilters,
                    shape = CircleShape,
                    color = MaterialTheme.colorScheme.surface,
                    shadowElevation = 2.dp,
                    modifier = Modifier.size(44.dp).semantics { if (count > 0) stateDescription = count.toString() }.testTag("map_filters"),
                ) {
                    Box(contentAlignment = Alignment.Center) { Icon(FilterIcon, contentDescription = label) }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FilterSheet(scene: MapScene, filters: MapFilters, apply: (MapFilters) -> Unit, onDismiss: () -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp).navigationBarsPadding().verticalScroll(rememberScrollState())
                .semantics { testTagsAsResourceId = true }.testTag("map_filter_sheet"),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    stringResource(R.string.map_filters),
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f).semantics { heading() },
                )
                if (scene.filters.activeCount > 0) {
                    TextButton(onClick = { apply(filters.copy(went = WentFilter.ALL, kinds = emptySet())) }, modifier = Modifier.testTag("map_clear_kinds")) {
                        Text(stringResource(R.string.map_clearCategoryFilters))
                    }
                }
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_done), fontWeight = FontWeight.Bold) }
            }
            if (scene.showsWentSwitch) {
                Text(stringResource(R.string.map_visitStatus), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 8.dp, bottom = 6.dp))
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().testTag("map_visit_status")) {
                    WentFilter.entries.forEachIndexed { index, option ->
                        SegmentedButton(
                            selected = scene.filters.went == option,
                            onClick = { apply(filters.copy(went = option)) },
                            shape = SegmentedButtonDefaults.itemShape(index, WentFilter.entries.size),
                        ) { Text(stringResource(visitTitle(option))) }
                    }
                }
            }
            for (kind in scene.chips) {
                val selected = kind in filters.kinds
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        .toggleable(value = selected, role = Role.Checkbox) {
                            apply(filters.copy(kinds = if (selected) filters.kinds - kind else filters.kinds + kind))
                        }
                        .testTag("map_kind_${kind.raw}"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Icon(kind.icon, contentDescription = null, tint = MapPinPalette.color(kind), modifier = Modifier.size(22.dp))
                    Text(stringResource(kind.label), fontSize = 16.sp, modifier = Modifier.weight(1f))
                    Text(scene.chipCounts[kind]?.toString().orEmpty(), color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Checkbox(checked = selected, onCheckedChange = null)
                }
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}

private fun visitTitle(scope: WentFilter): Int = when (scope) {
    WentFilter.ALL -> R.string.map_filterAll
    WentFilter.WANT -> R.string.passport_wantToGo
    WentFilter.WENT -> R.string.passport_wentNoDate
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

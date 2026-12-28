package app.shelvr.save.city

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconToggleButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.shelvr.kit.city.CityCalls
import app.shelvr.kit.city.CityCover
import app.shelvr.kit.city.CityPlace
import app.shelvr.kit.city.CitySave
import app.shelvr.kit.city.CuratedCity
import app.shelvr.kit.library.LibraryCity
import app.shelvr.kit.map.MapVisit
import app.shelvr.save.R
import app.shelvr.save.library.CityPhoto
import app.shelvr.save.library.CityPhotoSource
import app.shelvr.save.library.rememberCityPhotoSource
import app.shelvr.save.progressTrack
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.android.gms.maps.model.LatLngBounds
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.Marker
import com.google.maps.android.compose.MarkerState
import com.google.maps.android.compose.rememberCameraPositionState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun CityScreen(city: String, navigator: CityNavigator, openOther: ((String) -> Unit)?) {
    val backend = rememberCityBackend()
    var attempt by remember { mutableIntStateOf(0) }
    val saves by backend.collect<List<CitySave>>(CityCalls.citySaves(city), city to attempt)
    val visits by backend.collect<List<MapVisit>>(CityCalls.visits(), attempt)
    val cities by backend.collect<List<LibraryCity>>(CityCalls.cities(), attempt)
    val cover = cities.value?.let { CityCover.of(it, city) }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val failedMessage = stringResource(R.string.city_try_again)
    val proMessage = stringResource(R.string.city_pro_required)
    var changing by remember { mutableStateOf(false) }
    val retryLabel = stringResource(R.string.city_retry)
    val visitsFailed = visits is Loaded.Failed
    LaunchedEffect(visitsFailed) {
        if (visitsFailed && snackbar.showSnackbar(failedMessage, retryLabel) == SnackbarResult.ActionPerformed) attempt++
    }
    CityScaffold(city, navigator.back, snackbar) { padding ->
        when (val loaded = saves) {
            Loaded.Loading -> Loading(Modifier.padding(padding))
            is Loaded.Failed -> RetryBox({ attempt++ }, Modifier.padding(padding))
            is Loaded.Ready -> {
                val pins = remember(loaded.value) { CityPlace.pins(loaded.value) }
                val marks = visits.value
                val went = remember(pins, marks) { CityPlace.visited(marks.orEmpty(), pins) }
                val remaining = remember(loaded.value, pins) { CityPlace.remainingSaves(loaded.value, pins) }
                CityContent(
                    city = city,
                    cover = cover,
                    coverLoading = cities is Loaded.Loading,
                    pins = pins,
                    went = went,
                    visitsKnown = marks != null,
                    canStamp = marks != null && !changing,
                    remaining = remaining,
                    empty = loaded.value.isEmpty(),
                    padding = padding,
                    navigator = navigator,
                    openItem = openOther?.let { open -> { id: String -> open("/item/$id") } },
                    stamp = { pin, next ->
                        changing = true
                        scope.launch {
                            try {
                                backend.perform(CityCalls.changeVisit(pin, next))
                                changing = false
                            } catch (error: CancellationException) {
                                throw error
                            } catch (error: Exception) {
                                changing = false
                                snackbar.showSnackbar(if (error.isProRequired()) proMessage else failedMessage)
                            }
                        }
                    },
                )
            }
        }
    }
}

@Composable
private fun CityCoverImage(photo: CityPhotoSource?) {
    var shown by remember(photo) { mutableStateOf(false) }
    Box(
        Modifier.fillMaxWidth().height(200.dp).clip(RoundedCornerShape(24.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .then(if (shown) Modifier.testTag("city_cover") else Modifier),
    ) { photo?.let { CityPhoto(it) { shown = true } } }
}

@Composable
private fun CityContent(
    city: String,
    cover: LibraryCity?,
    coverLoading: Boolean,
    pins: List<CityPlace>,
    went: Set<CityPlace>,
    visitsKnown: Boolean,
    canStamp: Boolean,
    remaining: List<CitySave>,
    empty: Boolean,
    padding: PaddingValues,
    navigator: CityNavigator,
    openItem: ((String) -> Unit)?,
    stamp: (CityPlace, Boolean) -> Unit,
) {
    var selected by remember { mutableStateOf<CityPlace?>(null) }
    val photo = cover?.let { rememberCityPhotoSource(it) }
    val showCover = photo?.current != null || (cover == null && coverLoading)
    LazyColumn(
        Modifier.fillMaxSize().testTag("city_page"),
        contentPadding = PaddingValues(
            start = 16.dp,
            end = 16.dp,
            top = padding.calculateTopPadding(),
            bottom = padding.calculateBottomPadding() + 24.dp,
        ),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (showCover) item("cover") { CityCoverImage(photo) }
        if (pins.isNotEmpty()) {
            item("map") { CityMap(pins, went, selected) { selected = it } }
            selected?.takeIf { it in pins }?.let { pin ->
                item("selected") {
                    SectionCard {
                        ListItem(
                            leadingContent = { Icon(Icons.Filled.Place, null, tint = MaterialTheme.colorScheme.primary) },
                            colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
                            modifier = Modifier.clickable(enabled = openItem != null) { openItem?.invoke(pin.itemId) },
                        ) { Text(pin.name) }
                    }
                }
            }
            if (visitsKnown) item("progress") { Progress(went.size, pins.size) }
            item("votes") { CityVotesSection(city, pins) }
            item("actions") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    ActionCard(stringResource(R.string.plan_go_out), stringResource(R.string.go_out_date_detail), Icons.Filled.Favorite, {
                        navigator.open(CityRoute.GoOut(city, from = "city"))
                    })
                    ActionCard(stringResource(R.string.plan_trip), stringResource(R.string.go_out_trip_detail), Icons.Filled.DateRange, {
                        navigator.open(CityRoute.BlankTrip(city))
                    })
                    ActionCard(stringResource(R.string.city_card_share), null, Icons.Filled.Share, {
                        navigator.open(CityRoute.Card(city))
                    }, emphasized = false)
                }
            }
            item("pins") {
                SectionCard {
                    pins.forEachIndexed { index, pin ->
                        if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                        PinRow(pin, pin in went, canStamp, openItem?.let { open -> { open(pin.itemId) } }) { stamp(pin, it) }
                    }
                }
            }
        }
        if (remaining.isNotEmpty()) {
            item("remaining") {
                SectionCard {
                    remaining.forEachIndexed { index, save ->
                        if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                        ListItem(
                            colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
                            modifier = Modifier.clickable(enabled = openItem != null) { openItem?.invoke(save.id) },
                        ) { Text(save.title ?: save.url ?: save.id, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                    }
                }
            }
        }
        if (empty) {
            item("empty") {
                EmptyState(Icons.Filled.LocationOn, stringResource(R.string.city_no_places_left), stringResource(R.string.city_no_places_left_body, city))
            }
        }
    }
}

@Composable
private fun Progress(visited: Int, total: Int) {
    Column(Modifier.padding(horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            pluralStringResource(R.plurals.city_places_visited, total, visited, total),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        LinearProgressIndicator(
            progress = { if (total == 0) 0f else visited.toFloat() / total },
            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(4.dp)),
            trackColor = MaterialTheme.colorScheme.progressTrack,
        )
    }
}

@Composable
private fun PinRow(pin: CityPlace, visited: Boolean, canStamp: Boolean, open: (() -> Unit)?, toggle: (Boolean) -> Unit) {
    val label = if (visited) stringResource(R.string.city_unmark_visited, pin.name) else stringResource(R.string.city_stamp_place, pin.name)
    ListItem(
        leadingContent = { Icon(Icons.Filled.Place, null, tint = MaterialTheme.colorScheme.primary) },
        trailingContent = {
            IconToggleButton(
                checked = visited,
                onCheckedChange = toggle,
                enabled = canStamp,
                modifier = Modifier.semantics { contentDescription = label },
            ) {
                Icon(
                    if (visited) Icons.Filled.CheckCircle else Icons.Outlined.CheckCircle,
                    contentDescription = null,
                    tint = if (visited) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        },
        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
        modifier = Modifier.clickable(enabled = open != null) { open?.invoke() },
    ) { Text(pin.name, maxLines = 2, overflow = TextOverflow.Ellipsis) }
}

@Composable
private fun CityMap(pins: List<CityPlace>, went: Set<CityPlace>, selected: CityPlace?, select: (CityPlace?) -> Unit) {
    val shape = RoundedCornerShape(20.dp)
    if (LocalInspectionMode.current) return
    val first = pins.first()
    val camera = rememberCameraPositionState { position = CameraPosition.fromLatLngZoom(LatLng(first.lat, first.lng), 12f) }
    var loaded by remember { mutableStateOf(false) }
    LaunchedEffect(loaded, pins) {
        if (!loaded) return@LaunchedEffect
        val framed = pins.distinctBy { it.lat to it.lng }
        if (framed.size == 1) {
            camera.move(CameraUpdateFactory.newLatLngZoom(LatLng(framed[0].lat, framed[0].lng), 14f))
        } else {
            val bounds = LatLngBounds.builder().apply { framed.forEach { include(LatLng(it.lat, it.lng)) } }.build()
            camera.move(CameraUpdateFactory.newLatLngBounds(bounds, 96))
        }
    }
    GoogleMap(
        modifier = Modifier.fillMaxWidth().height(260.dp).clip(shape).testTag("city_map"),
        cameraPositionState = camera,
        uiSettings = MapUiSettings(zoomControlsEnabled = false, mapToolbarEnabled = false),
        onMapLoaded = { loaded = true },
        onMapClick = { select(null) },
    ) {
        pins.forEach { pin ->
            Marker(
                state = remember(pin) { MarkerState(LatLng(pin.lat, pin.lng)) },
                title = pin.name,
                alpha = if (selected == null || selected == pin) 1f else 0.7f,
                onClick = {
                    select(pin)
                    false
                },
                icon = if (pin in went) visitedMarker() else null,
            )
        }
    }
}

private fun visitedMarker() = com.google.android.gms.maps.model.BitmapDescriptorFactory
    .defaultMarker(com.google.android.gms.maps.model.BitmapDescriptorFactory.HUE_ORANGE)

@Composable
fun CitiesScreen(navigator: CityNavigator, pick: CityRoute.Pick, listId: String?, date: String? = null) {
    val backend = rememberCityBackend()
    var attempt by remember { mutableIntStateOf(0) }
    val cities by if (listId != null) {
        val list by backend.collect<SharedListCities?>(CityCalls.goOutList(listId), listId to attempt)
        remember(list) { mutableStateOf(list.map { shared -> shared?.cities.orEmpty().map { CityRow(it, count = 0.0) } }) }
    } else {
        backend.collect<List<CityRow>>(CityCalls.cities(), attempt)
    }
    val planning = pick != CityRoute.Pick.CITY
    var query by rememberSaveable { mutableStateOf("") }
    val name = query.trim()
    var asked by remember { mutableStateOf(name) }
    LaunchedEffect(name) {
        if (name.isNotEmpty()) delay(300)
        asked = name
    }
    val curated = if (listId == null && pick == CityRoute.Pick.GO_OUT) backend.collect<CuratedCity>(CityCalls.curatedCity(asked), asked).value else null
    val searchable = rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(curated) { if (curated is Loaded.Ready) searchable.value = curated.value.open }
    val open = { city: String ->
        navigator.open(
            when (pick) {
                CityRoute.Pick.TRIP -> CityRoute.NewTrip(city, listId)
                CityRoute.Pick.GO_OUT -> CityRoute.DatePlan(city, listId, date).takeIf { listId != null || date != null } ?: CityRoute.GoOut(city)
                CityRoute.Pick.CITY -> CityRoute.City(city)
            },
        )
    }
    val title = when (pick) {
        CityRoute.Pick.TRIP -> R.string.plan_trip
        CityRoute.Pick.GO_OUT -> R.string.plan_go_out
        CityRoute.Pick.CITY -> R.string.city_cities
    }
    CityScaffold(stringResource(title), navigator.back) { padding ->
        when (val loaded = cities) {
            Loaded.Loading -> Loading(Modifier.padding(padding))
            is Loaded.Failed -> RetryBox({ attempt++ }, Modifier.padding(padding))
            is Loaded.Ready -> LazyColumn(
                Modifier.fillMaxSize().testTag("cities"),
                contentPadding = PaddingValues(top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding()),
            ) {
                val rows = if (planning && listId == null) loaded.value.filter { it.placeCount != 0.0 } else loaded.value
                val shown = if (searchable.value) rows.filter { it.city.contains(name, ignoreCase = true) } else rows
                val added = if (name.isEmpty()) null else (curated as? Loaded.Ready)?.value?.adds(shown.map { it.city })
                if (searchable.value) {
                    item {
                        OutlinedTextField(
                            query,
                            { query = it },
                            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).testTag("cities_search"),
                            label = { Text(stringResource(R.string.tripSetup_searchCity)) },
                            singleLine = true,
                        )
                    }
                }
                added?.let { city ->
                    item {
                        ListItem(
                            leadingContent = { Icon(Icons.Filled.LocationOn, null, tint = MaterialTheme.colorScheme.primary) },
                            modifier = Modifier.clickable { open(city) }.testTag("cities_curated"),
                        ) { Text(city) }
                    }
                }
                if (searchable.value && shown.isEmpty() && added == null) {
                    val searched = name.isNotEmpty() && asked == name && curated is Loaded.Ready
                    if (searched || name.isEmpty()) {
                        item { EmptyState(Icons.Filled.LocationOn, stringResource(if (searched) R.string.hybrid_noCity else R.string.plan_empty_title), null) }
                    }
                } else if (rows.isEmpty() && !searchable.value) {
                    item { EmptyState(Icons.Filled.LocationOn, stringResource(R.string.plan_empty_title), if (planning) stringResource(R.string.plan_needs_places) else null) }
                }
                items(shown, key = { it.city }) { row ->
                    ListItem(
                        supportingContent = {
                            if (listId == null) {
                                val places = (row.placeCount ?: row.count).toInt()
                                val visited = row.visitedCount?.toInt() ?: 0
                                Text(pluralStringResource(R.plurals.city_places_visited, places, visited, places))
                            }
                        },
                        leadingContent = { Icon(Icons.Filled.LocationOn, null, tint = MaterialTheme.colorScheme.primary) },
                        modifier = Modifier.clickable { open(row.city) },
                    ) { Text(row.city) }
                }
            }
        }
    }
}

@kotlinx.serialization.Serializable
private data class SharedListCities(val cities: List<String> = emptyList())

@kotlinx.serialization.Serializable
data class CityRow(val city: String, val count: Double, val placeCount: Double? = null, val visitedCount: Double? = null)

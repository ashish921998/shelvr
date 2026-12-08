package app.shelvr.save.library

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.snapping.SnapPosition
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.shelvr.kit.library.LibraryCity
import app.shelvr.save.R
import app.shelvr.save.platform.copy
import coil3.compose.AsyncImage

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LibraryCitiesScreen(library: LibraryViewModel, back: () -> Unit, openCity: ((String) -> Unit)?) {
    val state by library.cities.collectAsStateWithLifecycle()
    Scaffold(
        modifier = Modifier.testTag("library_cities_screen"),
        topBar = { TopAppBar(title = { Text(stringResource(R.string.homePlaces_cities)) }, navigationIcon = { BackButton(back) }) },
    ) { padding ->
        val grid = Modifier.fillMaxSize()
        val contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = padding.calculateTopPadding() + 8.dp, bottom = padding.calculateBottomPadding() + 16.dp)
        when (val current = state) {
            LibraryViewModel.CitiesState.Failed -> Box(grid.padding(padding), contentAlignment = Alignment.Center) { RetryMessage(library::retryCities) }
            LibraryViewModel.CitiesState.Loading -> {
                val alpha = skeletonAlpha()
                LazyVerticalGrid(GridCells.Adaptive(150.dp), grid, contentPadding = contentPadding, userScrollEnabled = false, horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    items(6) { index ->
                        Column(if (index == 0) Modifier else Modifier.clearAndSetSemantics { }, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            SkeletonBlock(null, 140.dp, alpha, 10.dp)
                            SkeletonBlock(100.dp, 14.dp, alpha)
                            SkeletonBlock(30.dp, 10.dp, alpha)
                        }
                    }
                }
            }
            is LibraryViewModel.CitiesState.Loaded -> if (current.cities.isEmpty()) {
                Box(grid.padding(padding), contentAlignment = Alignment.Center) {
                    Message(stringResource(R.string.homePlaces_emptyTitle), body = stringResource(R.string.homePlaces_emptyBody), icon = ShelvrIcons.City)
                }
            } else {
                LazyVerticalGrid(GridCells.Adaptive(150.dp), grid, contentPadding = contentPadding, horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    items(current.cities, key = { it.city }) { city ->
                        CityCard(city, openCity?.let { open -> { open(city.city) } })
                    }
                }
            }
        }
    }
}

@Composable
private fun CityCard(city: LibraryCity, onClick: (() -> Unit)?) {
    val clickable = if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier
    Column(clickable.testTag("city_card"), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(
            Modifier.fillMaxWidth().height(140.dp).clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.surfaceContainer),
        ) { CityPhoto(city) }
        Text(city.city, style = MaterialTheme.typography.titleMedium)
        city.places?.let { count ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Icon(Icons.Filled.LocationOn, null, Modifier.size(14.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(pluralStringResource(R.plurals.city_places_visited, count, city.visitedCount?.toInt() ?: 0, count), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

class CityPhotoSource(private val candidates: List<String>) {
    var failures by mutableIntStateOf(0)
    val current: String? get() = candidates.getOrNull(failures)
}

@Composable
fun rememberCityPhotoSource(city: LibraryCity): CityPhotoSource {
    val context = LocalContext.current
    return remember(city) {
        val asset = "library-city-" + LibraryCity.coverName(city.city) + ".jpg"
        val bundled = runCatching { context.assets.open(asset).close() }.isSuccess
        CityPhotoSource(city.coverCandidates(if (bundled) "file:///android_asset/$asset" else null))
    }
}

@Composable
fun CityPhoto(city: LibraryCity) = CityPhoto(rememberCityPhotoSource(city))

@Composable
fun CityPhoto(photo: CityPhotoSource, onLoaded: () -> Unit = {}) {
    val source = photo.current ?: return
    AsyncImage(
        model = source,
        contentDescription = null,
        contentScale = ContentScale.Crop,
        onError = { photo.failures += 1 },
        onSuccess = { onLoaded() },
        modifier = Modifier.fillMaxSize(),
    )
}

@Composable
fun CitiesCarousel(cities: List<LibraryCity>, openAll: () -> Unit, openCity: (String) -> Unit) {
    Column(Modifier.testTag("library_cities_carousel"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                stringResource(R.string.homePlaces_cities),
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            IconButton(onClick = openAll, modifier = Modifier.testTag("library_cities_all")) {
                Icon(Icons.AutoMirrored.Filled.ArrowForward, stringResource(R.string.homePlaces_cities))
            }
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val columnWidth = maxWidth - 40.dp
            val row = rememberLazyListState()
            LazyRow(state = row, horizontalArrangement = Arrangement.spacedBy(10.dp), flingBehavior = rememberSnapFlingBehavior(row, SnapPosition.Start)) {
                items(cities.chunked(3), key = { column -> column.first().city }) { column ->
                    Column(Modifier.width(columnWidth), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        column.forEach { city -> CarouselCity(city) { openCity(city.city) } }
                    }
                }
            }
        }
    }
}

@Composable
private fun CarouselCity(city: LibraryCity, onClick: () -> Unit) {
    FeaturedCard(Modifier.clickable(onClick = onClick).testTag("carousel_city")) {
        Row(Modifier.padding(10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(
                Modifier.size(56.dp).clip(RoundedCornerShape(14.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh).clearAndSetSemantics { },
            ) { CityPhoto(city) }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(city.city, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                city.places?.let { count ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Icon(Icons.Filled.LocationOn, null, Modifier.size(14.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(copy(R.plurals.passport_placesCount, count), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

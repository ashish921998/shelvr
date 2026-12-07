package app.shelvr.save.city

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import app.shelvr.kit.city.CityCalls
import app.shelvr.kit.city.CityTrip
import app.shelvr.kit.city.TripEdit
import app.shelvr.kit.city.TripMatches
import app.shelvr.kit.city.TripPlaceChoice
import app.shelvr.kit.city.TripSavePlace
import app.shelvr.kit.city.TripSearchPlace
import app.shelvr.save.R
import app.shelvr.save.chipCheck
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun AddStopScreen(tripId: String, initialDay: Int, navigator: CityNavigator) {
    val backend = rememberCityBackend()
    val scope = rememberCoroutineScope()
    var attempt by remember { mutableIntStateOf(0) }
    val trip by backend.collect<CityTrip?>(CityCalls.cityTrip(tripId), tripId to attempt)
    val saves by backend.collect<List<TripSavePlace>>(CityCalls.tripSavePlaces(tripId), tripId to attempt)
    var day by rememberSaveable { mutableIntStateOf(initialDay) }
    var query by rememberSaveable { mutableStateOf("") }
    var found by remember { mutableStateOf<List<TripSearchPlace>>(emptyList()) }
    var message by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val empty = stringResource(R.string.trip_search_empty)
    val unavailable = stringResource(R.string.trip_search_unavailable)
    val addFailed = stringResource(R.string.trip_add_failed)
    val loadedTrip = trip.value
    LaunchedEffect(loadedTrip?.days?.size) { loadedTrip?.let { day = TripEdit.day(day, it.days.size) } }
    LaunchedEffect(query) {
        found = emptyList()
        message = null
        val phrase = query.trim()
        if (phrase.length < 2) return@LaunchedEffect
        delay(300)
        message = try {
            val match = backend.act<TripMatches>(CityCalls.searchTripPlaces(tripId, phrase, backend.locale))
            found = match.places
            if (match.places.isEmpty()) (if (match.available) empty else unavailable) else null
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            unavailable
        }
    }
    fun add(choice: TripPlaceChoice) {
        if (busy) return
        busy = true
        scope.launch {
            try {
                backend.perform(CityCalls.addTripStop(tripId, day, choice))
                navigator.back()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                message = addFailed
            } finally {
                busy = false
            }
        }
    }
    CityScaffold(stringResource(R.string.trip_add_place), navigator.back) { padding ->
        val currentSaves = saves.value
        when {
            trip is Loaded.Failed || saves is Loaded.Failed || (trip is Loaded.Ready && loadedTrip == null) ->
                RetryBox({ attempt++ }, Modifier.padding(padding))
            loadedTrip == null || currentSaves == null -> Loading(Modifier.padding(padding))
            else -> LazyColumn(
                Modifier.fillMaxSize().padding(padding).testTag("add_stop"),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                item {
                    Label(stringResource(R.string.trip_add_to))
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        items((0..loadedTrip.days.size).toList()) { value ->
                            FilterChip(day == value, { day = value }, enabled = !busy, leadingIcon = chipCheck(day == value), label = {
                                Text(if (value == 0) stringResource(R.string.trip_unplanned) else stringResource(R.string.trip_day, value))
                            })
                        }
                    }
                }
                item {
                    OutlinedTextField(
                        query, { query = it }, Modifier.fillMaxWidth().padding(vertical = 8.dp),
                        singleLine = true, enabled = !busy,
                        leadingIcon = { Icon(Icons.Filled.Search, null) },
                        placeholder = { Text(stringResource(R.string.trip_search_placeholder, loadedTrip.city)) },
                    )
                }
                items(currentSaves.filter { query.isBlank() || it.name.contains(query.trim(), ignoreCase = true) }) { place ->
                    ListItem(
                        leadingContent = { Icon(Icons.Filled.Star, null, tint = MaterialTheme.colorScheme.primary) },
                        modifier = Modifier.clickable(enabled = !busy) { add(TripPlaceChoice.Saved(place)) },
                    ) { Text(place.name) }
                }
                items(found) { place ->
                    ListItem(
                        supportingContent = {
                            val lines = listOfNotNull(
                                if (TripEdit.alreadyOnTrip(place, loadedTrip)) stringResource(R.string.trip_on_trip) else null,
                                place.area,
                            )
                            if (lines.isNotEmpty()) Text(lines.joinToString(" · "))
                        },
                        leadingContent = { Icon(Icons.Filled.Place, null) },
                        modifier = Modifier.clickable(enabled = !busy) { add(TripPlaceChoice.Search(place)) },
                    ) { Text(place.name) }
                }
                message?.let { item { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp)) } }
            }
        }
    }
}

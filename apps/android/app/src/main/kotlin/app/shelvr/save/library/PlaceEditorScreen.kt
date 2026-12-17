package app.shelvr.save.library

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import app.shelvr.kit.library.LibraryJson
import app.shelvr.kit.library.PlaceEdits
import app.shelvr.kit.library.PlaceMatches
import app.shelvr.kit.library.SaveSpots
import app.shelvr.save.R
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

private val PlaceEditsSaver = Saver<PlaceEdits?, String>(
    save = { edits -> edits?.let { LibraryJson.encodeToString(PlaceEdits.serializer(), it) } },
    restore = { LibraryJson.decodeFromString(PlaceEdits.serializer(), it) },
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlaceEditorScreen(id: String, repository: LibraryRepository, back: () -> Unit, leave: () -> Unit) {
    var attempt by rememberSaveable { mutableIntStateOf(0) }
    var edits by rememberSaveable(stateSaver = PlaceEditsSaver) { mutableStateOf<PlaceEdits?>(null) }
    var loadMessage by remember { mutableStateOf<Int?>(null) }
    var city by rememberSaveable { mutableStateOf("") }
    var query by rememberSaveable { mutableStateOf("") }
    var replacing by rememberSaveable { mutableStateOf<Int?>(null) }
    var matches by remember { mutableStateOf(emptyList<PlaceMatches.Match>()) }
    var busy by remember { mutableStateOf(false) }
    var message by rememberSaveable { mutableStateOf<Int?>(null) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(id, attempt) {
        if (edits != null) return@LaunchedEffect
        loadMessage = null
        val snapshot = repository.places(id).first()
        snapshot.fold(
            onSuccess = { value ->
                when {
                    value == null -> loadMessage = R.string.common_unavailable
                    !value.ready -> loadMessage = R.string.placeCorrection_wait
                    else -> {
                        edits = PlaceEdits(value)
                        city = value.places.firstOrNull()?.city.orEmpty()
                    }
                }
            },
            onFailure = { loadMessage = R.string.errors_retrySoon },
        )
    }

    fun clearSearch() {
        query = ""
        matches = emptyList()
        replacing = null
        message = null
    }

    fun act(work: suspend () -> Unit) {
        if (busy) return
        scope.launch {
            busy = true
            try {
                work()
            } catch (error: CancellationException) {
                throw error
            } finally {
                busy = false
            }
        }
    }

    Scaffold(
        modifier = Modifier.testTag("place_editor"),
        topBar = { TopAppBar(title = { Text(stringResource(R.string.placeCorrection_title)) }, navigationIcon = { BackButton(back) }) },
    ) { padding ->
        val current = edits
        when {
            current != null -> LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = padding.calculateTopPadding() + 8.dp, bottom = padding.calculateBottomPadding() + 24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                val unmapped = SaveSpots.of(current.places, current.places).unmapped.toSet()
                itemsIndexed(current.places, key = { index, place -> "$index-${place.name}" }) { index, place ->
                    Column(Modifier.fillMaxWidth().testTag("edit_place_row")) {
                        Text(place.name, style = MaterialTheme.typography.titleMedium)
                        place.city?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                        if (place.name in unmapped) {
                            Text(stringResource(R.string.spots_notOnMap), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Row {
                            TextButton(onClick = {
                                replacing = index
                                city = place.city.orEmpty()
                                query = place.name
                                matches = emptyList()
                            }, enabled = !busy) { Text(stringResource(R.string.placeCorrection_replace)) }
                            TextButton(onClick = {
                                edits = current.remove(index)
                                clearSearch()
                            }, enabled = !busy, modifier = Modifier.testTag("remove_place")) { Text(stringResource(R.string.placeCorrection_remove), color = MaterialTheme.colorScheme.error) }
                        }
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    }
                }
                item(key = "hint") {
                    Text(stringResource(R.string.placeCorrection_hint), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                item(key = "search") {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            city,
                            {
                                city = it
                                matches = emptyList()
                            },
                            label = { Text(stringResource(R.string.placeCorrection_city)) },
                            singleLine = true,
                            enabled = !busy,
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                            modifier = Modifier.fillMaxWidth().testTag("place_city"),
                        )
                        OutlinedTextField(
                            query,
                            {
                                query = it
                                matches = emptyList()
                            },
                            label = { Text(stringResource(R.string.placeCorrection_search)) },
                            singleLine = true,
                            enabled = !busy,
                            modifier = Modifier.fillMaxWidth().testTag("place_query"),
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                onClick = {
                                    act {
                                        matches = emptyList()
                                        message = null
                                        try {
                                            val result = repository.findPlace(query, city, id)
                                            matches = result.matches
                                            if (matches.isEmpty()) {
                                                message = if (result.available) R.string.tripPlanner_searchEmpty else R.string.tripPlanner_searchUnavailable
                                            }
                                        } catch (error: CancellationException) {
                                            throw error
                                        } catch (error: Exception) {
                                            message = if (LibraryRepository.needsPro(error)) R.string.item_needs_pro else R.string.errors_retrySoon
                                        }
                                    }
                                },
                                enabled = !busy && PlaceEdits.canSearch(city, query),
                                modifier = Modifier.testTag("place_search"),
                            ) { Text(stringResource(R.string.placeCorrection_search)) }
                            if (replacing != null) TextButton(onClick = ::clearSearch, enabled = !busy) { Text(stringResource(R.string.common_cancel)) }
                        }
                    }
                }
                itemsIndexed(matches, key = { index, match -> "match-$index-${match.place.name}" }) { _, match ->
                    Column(
                        Modifier.fillMaxWidth().clickable(enabled = !busy) {
                            edits = current.choose(match.place, city, replacing)
                            clearSearch()
                        }.heightIn(min = 48.dp).padding(vertical = 6.dp).testTag("place_match"),
                    ) {
                        Text(match.place.name, style = MaterialTheme.typography.bodyLarge)
                        match.area?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    }
                }
                item(key = "save") {
                    Button(
                        onClick = {
                            act {
                                try {
                                    repository.savePlaces(current, id)
                                    leave()
                                } catch (error: CancellationException) {
                                    throw error
                                } catch (error: Exception) {
                                    message = if (LibraryRepository.needsPro(error)) R.string.item_needs_pro else R.string.placeCorrection_retry
                                }
                            }
                        },
                        enabled = !busy && current.changed,
                        modifier = Modifier.fillMaxWidth().testTag("save_places"),
                    ) { Text(stringResource(R.string.placeCorrection_save)) }
                }
                message?.let { text ->
                    item(key = "message") { Text(stringResource(text), color = MaterialTheme.colorScheme.onSurfaceVariant) }
                }
            }
            loadMessage != null -> Column(
                Modifier.fillMaxSize().padding(padding),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) { RetryMessage({ attempt += 1 }, title = stringResource(loadMessage!!)) }
            else -> CenteredLoading(Modifier.padding(padding))
        }
    }
}

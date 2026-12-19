package app.shelvr.save.library

import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import app.shelvr.kit.library.EditablePlace
import app.shelvr.kit.library.LibraryJson
import app.shelvr.kit.library.LibrarySave
import app.shelvr.kit.library.PlaceEdits
import app.shelvr.kit.library.SavePlaces
import app.shelvr.kit.library.SaveSpotReveal
import app.shelvr.kit.library.SpotRemoval
import app.shelvr.kit.library.StagedPin
import app.shelvr.save.R
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.copy
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.builtins.ListSerializer

private val StagedSaver = Saver<List<StagedPin>, String>(
    save = { LibraryJson.encodeToString(ListSerializer(StagedPin.serializer()), it) },
    restore = { LibraryJson.decodeFromString(ListSerializer(StagedPin.serializer()), it) },
)

private enum class SpotsExit { DONE, CITY, FIX }

private class SpotWrites {
    var last: Deferred<Boolean>? = null
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SaveSpotRevealScreen(
    id: String,
    repository: LibraryRepository,
    back: () -> Unit,
    skip: () -> Unit,
    finish: (String?) -> Unit,
    fix: () -> Unit,
) {
    val app = LocalContext.current.applicationContext as ShelvrApplication
    val started = rememberSaveable { System.currentTimeMillis() }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var save by remember { mutableStateOf<LibrarySave?>(null) }
    var loaded by remember { mutableStateOf(false) }
    var ready by rememberSaveable { mutableStateOf<Long?>(null) }
    var reported by rememberSaveable { mutableStateOf(false) }
    var staged by rememberSaveable(stateSaver = StagedSaver) { mutableStateOf(emptyList<StagedPin>()) }
    var undo by remember { mutableStateOf<EditablePlace?>(null) }
    var written by rememberSaveable { mutableIntStateOf(0) }
    var pinCount by rememberSaveable { mutableIntStateOf(0) }
    var latched by rememberSaveable { mutableStateOf<String?>(null) }
    var left by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var failedExit by remember { mutableStateOf<SpotsExit?>(null) }
    val writes = remember { SpotWrites() }
    val scope = rememberCoroutineScope()

    fun report(event: String, properties: Map<String, Any>) {
        if (reported) return
        reported = true
        Analytics.capture(event, properties)
    }

    fun log(via: String) {
        if (left || pinCount == 0) return
        left = true
        Analytics.capture("share_spots_left", mapOf("pin_count" to pinCount, "removed" to written + staged.size, "via" to via))
    }

    fun persist(): Deferred<Boolean> {
        val previous = writes.last
        val pending = staged
        undo = null
        val result = CompletableDeferred<Boolean>()
        app.scope.launch {
            try {
                previous?.await()
                val saved = pending.isEmpty() || SpotRemoval.write(
                    pending,
                    list = { withTimeoutOrNull(8_000) { repository.places(id).filter { it.getOrNull()?.ready != false }.first().getOrThrow() } },
                ) { places, version -> repository.savePlaces(PlaceEdits(SavePlaces(version, true, emptyList()), places), id) }
                if (saved) {
                    written += pending.size
                    staged = staged.filterNot { it in pending }
                } else {
                    Analytics.failure("spots_removal_failed")
                }
                result.complete(saved)
            } finally {
                result.complete(false)
            }
        }
        writes.last = result
        return result
    }

    fun leaveAfterWrite(action: SpotsExit, city: String) {
        if (busy) return
        busy = true
        failedExit = null
        scope.launch {
            try {
                if (!persist().await()) {
                    failedExit = action
                    return@launch
                }
                when (action) {
                    SpotsExit.DONE -> {
                        log("done")
                        finish(null)
                    }
                    SpotsExit.CITY -> {
                        log("city")
                        finish(city)
                    }
                    SpotsExit.FIX -> {
                        log("fix")
                        fix()
                    }
                }
            } finally {
                busy = false
            }
        }
    }

    val activity = LocalActivity.current
    val leaveOnDispose by rememberUpdatedState({
        if (activity?.isChangingConfigurations != true) {
            log("back")
            persist()
        }
    })
    DisposableEffect(Unit) { onDispose { leaveOnDispose() } }

    LaunchedEffect(id) {
        repository.save(id).collect { result ->
            result.fold(
                onSuccess = { entry ->
                    if (ready == null && entry?.status == "ready") ready = System.currentTimeMillis()
                    save = entry
                },
                onFailure = { if (save?.status != "ready") save = null },
            )
            loaded = true
        }
    }

    val computed = SaveSpotReveal.result(save, loaded, (now - started) / 1000.0, ready?.let { (now - it) / 1000.0 } ?: 0.0)
    val reveal = if (computed is SaveSpotReveal.Spots) computed else latched?.let { SaveSpotReveal.Spots(it, emptyList()) } ?: computed

    LaunchedEffect(reveal is SaveSpotReveal.Spots) {
        if (reveal is SaveSpotReveal.Spots) return@LaunchedEffect
        while (true) {
            delay(500)
            now = System.currentTimeMillis()
        }
    }

    when (reveal) {
        SaveSpotReveal.Finding -> Scaffold(topBar = { TopAppBar(title = {}, navigationIcon = { BackButton(back) }) }) { padding ->
            Box(Modifier.fillMaxSize().padding(padding).testTag("spots_finding"), contentAlignment = Alignment.Center) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    CircularProgressIndicator()
                    Text(stringResource(R.string.spots_finding))
                }
            }
        }
        SaveSpotReveal.Map -> LaunchedEffect(Unit) {
            report("share_spots_skipped", mapOf("reason" to SaveSpotReveal.skipReason(save, loaded), "waited_ms" to now - started))
            skip()
        }
        is SaveSpotReveal.Spots -> {
            val city = reveal.city
            val pins = reveal.pins
            if (computed is SaveSpotReveal.Spots) {
                LaunchedEffect(Unit) {
                    latched = city
                    pinCount = pins.size
                    report("share_spots_revealed", mapOf("pin_count" to pins.size, "waited_ms" to now - started))
                }
            }
            val shown = pins.filter { pin -> staged.none { SpotRemoval.samePin(pin, it) } }
            Scaffold(
                modifier = Modifier.testTag("spots_reveal"),
                topBar = { TopAppBar(title = { Text(copy(R.string.spots_addedTo, "city" to city)) }, navigationIcon = { BackButton(back) }) },
                bottomBar = { SpotsBar(undo, failedExit, busy, restore = { pin ->
                    Analytics.capture("share_spots_place_restored", mapOf("pin_count" to pinCount))
                    staged.indexOfLast { it.place == pin }.takeIf { it >= 0 }?.let { index -> staged = staged.filterIndexed { i, _ -> i != index } }
                    undo = null
                }, retry = { exit ->
                    val next = if (exit == SpotsExit.CITY && shown.isEmpty()) SpotsExit.DONE else exit
                    leaveAfterWrite(next, city)
                }, expire = { undo = null }) },
            ) { padding ->
                LazyColumn(
                    Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = padding.calculateTopPadding() + 8.dp, bottom = padding.calculateBottomPadding() + 24.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    if (shown.isNotEmpty()) item { PinsMap(shown) }
                    itemsIndexed(shown, key = { index, pin -> "$index-${pin.name}" }) { _, pin ->
                        Row(Modifier.fillMaxWidth().testTag("spot_row"), verticalAlignment = Alignment.CenterVertically) {
                            Text(pin.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                            IconButton(
                                onClick = {
                                    Analytics.capture("share_spots_place_removed", mapOf("pin_count" to pinCount))
                                    staged = staged + SpotRemoval.stage(pin, pins)
                                    undo = pin
                                },
                                enabled = !busy,
                                modifier = Modifier.testTag("spot_remove"),
                            ) {
                                Icon(Icons.Filled.Close, copy(R.string.spots_removePlace, "name" to pin.name))
                            }
                        }
                    }
                    if (shown.isEmpty()) item { Text(stringResource(R.string.spots_noneLeft), color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    item {
                        if (shown.isNotEmpty()) {
                            Button(
                                onClick = {
                                    Analytics.capture("share_spots_city_opened", mapOf("pin_count" to shown.size))
                                    leaveAfterWrite(SpotsExit.CITY, city)
                                },
                                enabled = !busy,
                                modifier = Modifier.fillMaxWidth().testTag("spots_open_city"),
                            ) { Text(copy(R.string.spots_openCity, "city" to city)) }
                        }
                    }
                    item {
                        OutlinedButton(onClick = { leaveAfterWrite(SpotsExit.DONE, city) }, enabled = !busy, modifier = Modifier.fillMaxWidth().testTag("spots_done")) {
                            Text(stringResource(R.string.common_done))
                        }
                    }
                    item {
                        TextButton(
                            onClick = {
                                Analytics.capture("share_spots_fix_opened", mapOf("pin_count" to pinCount, "staged_removals" to staged.size))
                                leaveAfterWrite(SpotsExit.FIX, city)
                            },
                            enabled = !busy,
                            modifier = Modifier.testTag("spots_fix"),
                        ) { Text(stringResource(R.string.spots_fixPlaces)) }
                    }
                    if (busy) item { CircularProgressIndicator() }
                }
            }
        }
    }
}

@Composable
private fun SpotsBar(
    undo: EditablePlace?,
    failedExit: SpotsExit?,
    busy: Boolean,
    restore: (EditablePlace) -> Unit,
    retry: (SpotsExit) -> Unit,
    expire: () -> Unit,
) {
    if (undo != null) {
        LaunchedEffect(undo) {
            delay(6_000)
            expire()
        }
        SpotsBarRow(copy(R.string.cityMap_removedPlace, "name" to undo.name), stringResource(R.string.common_undo), enabled = true, tag = "spots_undo") { restore(undo) }
    } else if (failedExit != null) {
        SpotsBarRow(stringResource(R.string.errors_tryAgain), stringResource(R.string.common_retry), enabled = !busy, tag = "spots_retry") { retry(failedExit) }
    }
}

@Composable
private fun SpotsBarRow(message: String, action: String, enabled: Boolean, tag: String, onClick: () -> Unit) {
    Surface(Modifier.fillMaxWidth().padding(16.dp), shape = MaterialTheme.shapes.medium, tonalElevation = 3.dp) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(message, Modifier.weight(1f))
            TextButton(onClick = onClick, enabled = enabled, modifier = Modifier.testTag(tag)) { Text(action) }
        }
    }
}

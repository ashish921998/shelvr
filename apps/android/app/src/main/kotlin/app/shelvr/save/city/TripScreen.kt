package app.shelvr.save.city

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.shelvr.kit.city.BlankTrip
import app.shelvr.kit.city.CityCalls
import app.shelvr.kit.city.CityTrip
import app.shelvr.kit.city.ConvexCall
import app.shelvr.kit.city.TripEdit
import app.shelvr.kit.city.TripPosition
import app.shelvr.kit.city.TripShare
import app.shelvr.kit.social.SocialCalls
import app.shelvr.save.R
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.library.ShelvrIcons
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.copy
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

@Composable
fun TripScreen(id: String, sharedOnly: Boolean, navigator: CityNavigator) {
    val backend = rememberCityBackend()
    var attempt by remember { mutableIntStateOf(0) }
    val loaded by backend.collect<CityTrip?>(CityCalls.cityTrip(id, sharedOnly), Triple(id, sharedOnly, attempt))
    var shareAttempt by remember { mutableIntStateOf(0) }
    val shareToken by backend.collect<String?>(SocialCalls.shareToken(id), id to shareAttempt)
    val sharing = viewModel<TripSharing>()
    val context = LocalContext.current
    val deployment = remember(context) { (context.applicationContext as ShelvrApplication).backend.environment.convexUrl }
    val inviting by sharing.gate.busy.collectAsStateWithLifecycle()
    var confirmingInvite by rememberSaveable { mutableStateOf(false) }
    val link = shareToken.value?.takeIf { it != sharing.revoked }
    val invite: (() -> Unit)? = if (sharedOnly || shareToken !is Loaded.Ready) {
        null
    } else {
        {
            Analytics.capture("trip_invite_tapped", mapOf("had_link" to (link != null)))
            if (TripShare.confirmsInvite(link)) confirmingInvite = true else sharing.invite(backend, id, deployment, link)
        }
    }
    val trip = loaded.value
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var undoJob by remember { mutableStateOf<Job?>(null) }
    var editing by remember { mutableStateOf<CityTrip.Stop?>(null) }
    var renaming by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    val editFailed = stringResource(R.string.trip_edit_failed)
    val undoLabel = stringResource(R.string.city_undo)
    val retrySoon = stringResource(R.string.city_retry_soon)
    fun change(work: suspend () -> Unit) {
        if (busy) {
            scope.launch { snackbar.showSnackbar(retrySoon) }
            return
        }
        busy = true
        undoJob?.cancel()
        scope.launch {
            try {
                work()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                snackbar.showSnackbar(editFailed)
            } finally {
                busy = false
            }
        }
    }
    fun offerUndo(stop: String, name: String, position: TripPosition) {
        undoJob = scope.launch {
            val result = snackbar.showSnackbar(name, undoLabel, duration = SnackbarDuration.Long)
            if (result == SnackbarResult.ActionPerformed) {
                change { backend.mutate<TripPosition>(CityCalls.moveTripStop(stop, position.day, position.index)) }
            }
        }
    }
    val title = trip?.let { it.name ?: stringResource(R.string.trip_title, it.city) } ?: ""
    CityScaffold(title, navigator.back, snackbar, actions = {
        if (trip != null) {
            Box {
                IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, stringResource(R.string.trip_actions)) }
                DropdownMenu(menu, { menu = false }) {
                    DropdownMenuItem({ Text(stringResource(R.string.trip_name)) }, { menu = false; renaming = true })
                    DropdownMenuItem(
                        { Text(stringResource(R.string.trip_delete), color = MaterialTheme.colorScheme.error) },
                        { menu = false; deleting = true },
                    )
                }
            }
        }
    }) { padding ->
        when {
            loaded is Loaded.Failed -> RetryBox({ attempt++ }, Modifier.padding(padding))
            loaded == Loaded.Loading -> Loading(Modifier.padding(padding))
            trip == null || (sharedOnly && trip.listId == null) -> EmptyState(
                Icons.Filled.DateRange,
                stringResource(R.string.trip_gone),
                null,
                Modifier.padding(padding),
            )
            else -> TripDays(
                trip, busy, padding, navigator, id,
                header = { TripSummaryHeader(title, trip, invite, inviting || sharing.revoking) },
                share = { TripShareSection(id, shareToken, sharing) { shareAttempt++ } },
                editing = { editing = it },
            ) { edit ->
                change {
                    val position = backend.mutate<TripPosition>(edit.call)
                    offerUndo(edit.stop.id, edit.stop.name, position)
                }
            }
        }
    }
    editing?.let { stop -> StopEditor(stop, { editing = null }) }
    TripShareHost(sharing)
    if (confirmingInvite) {
        AlertDialog(
            onDismissRequest = { confirmingInvite = false },
            title = { Text(stringResource(R.string.tripShare_confirmTitle)) },
            text = { Text(stringResource(R.string.tripShare_create)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmingInvite = false
                        Analytics.capture("trip_invite_confirmed")
                        sharing.invite(backend, id, deployment, link)
                    },
                    modifier = Modifier.testTag("trip_invite_confirm"),
                ) { Text(stringResource(R.string.tripShare_confirmAction)) }
            },
            dismissButton = { TextButton(onClick = { confirmingInvite = false }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
    if (renaming && trip != null) RenameDialog(trip.name.orEmpty(), { renaming = false }) { name ->
        renaming = false
        change { backend.perform(CityCalls.renameTrip(id, name)) }
    }
    if (deleting) {
        AlertDialog(
            onDismissRequest = { deleting = false },
            title = { Text(stringResource(R.string.trip_delete_title)) },
            text = { Text(stringResource(R.string.trip_delete_body)) },
            confirmButton = {
                TextButton(onClick = {
                    deleting = false
                    change {
                        backend.perform(CityCalls.deleteTrip(id))
                        navigator.back()
                    }
                }) { Text(stringResource(R.string.trip_delete), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { deleting = false }) { Text(stringResource(R.string.city_cancel)) } },
        )
    }
}

@Composable
private fun TripDays(
    trip: CityTrip,
    busy: Boolean,
    padding: PaddingValues,
    navigator: CityNavigator,
    id: String,
    header: @Composable () -> Unit,
    share: @Composable () -> Unit,
    editing: (CityTrip.Stop) -> Unit,
    move: (StopEdit) -> Unit,
) {
    val sections = trip.days.mapIndexed { index, stops -> index + 1 to stops } + (0 to trip.unplanned)
    LazyColumn(
        Modifier.fillMaxSize().testTag("trip"),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + 24.dp),
    ) {
        item("summary") { header() }
        sections.forEach { (day, stops) ->
            item("header$day") {
                Text(
                    if (day == 0) stringResource(R.string.trip_unplanned) else stringResource(R.string.trip_day, day),
                    style = MaterialTheme.typography.titleLarge,
                    fontFamily = FontFamily.Serif,
                    modifier = Modifier.padding(top = 20.dp, bottom = 8.dp, start = 4.dp),
                )
            }
            if (stops.isEmpty() && day != 0) {
                item("empty$day") {
                    Text(stringResource(R.string.trip_empty_day), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(4.dp))
                }
            }
            itemsIndexed(stops, key = { _, stop -> stop.id }) { index, stop ->
                StopRow(trip, stop, day, index, stops.size, busy, editing, move)
            }
            item("add$day") {
                TextButton(onClick = { navigator.open(CityRoute.AddStop(id, day)) }, enabled = !busy) {
                    Icon(Icons.Filled.Add, null)
                    Text(stringResource(R.string.trip_add_place), Modifier.padding(start = 6.dp))
                }
            }
        }
        item("share") { share() }
    }
}

@Composable
private fun TripSummaryHeader(title: String, trip: CityTrip, invite: (() -> Unit)?, inviting: Boolean) {
    Row(
        Modifier.fillMaxWidth().padding(top = 8.dp, start = 4.dp).testTag("trip_summary"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
            Text(title, style = MaterialTheme.typography.titleLarge, fontFamily = FontFamily.Serif, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(
                copy(R.plurals.trip_dayCount, trip.days.size) + " · " + copy(R.plurals.homePlaces_spotCount, trip.placeCount),
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (invite != null) {
            OutlinedButton(onClick = invite, enabled = !inviting, modifier = Modifier.testTag("trip_invite")) {
                Icon(ShelvrIcons.PersonAdd, null, Modifier.size(18.dp))
                Text(stringResource(R.string.tripShare_invite), Modifier.padding(start = 6.dp), maxLines = 1)
            }
        }
    }
}

@Composable
private fun StopRow(
    trip: CityTrip,
    stop: CityTrip.Stop,
    day: Int,
    index: Int,
    count: Int,
    busy: Boolean,
    editing: (CityTrip.Stop) -> Unit,
    move: (StopEdit) -> Unit,
) {
    val context = LocalContext.current
    var open by remember { mutableStateOf(false) }
    ListItem(
        supportingContent = {
            Column {
                listOfNotNull(stop.area, stop.time).forEach { Text(it, style = MaterialTheme.typography.labelMedium) }
                stop.why?.let { Text(it) }
                stop.note?.let { Text(it, color = MaterialTheme.colorScheme.primary) }
            }
        },
        trailingContent = {
            Box {
                IconButton(onClick = { open = true }, enabled = !busy) {
                    Icon(Icons.Filled.MoreVert, stringResource(R.string.trip_stop_actions, stop.name))
                }
                DropdownMenu(open, { open = false }) {
                    fun item(label: String, action: () -> Unit) = Pair(label, action)
                    val entries = buildList {
                        add(item(stringResource(R.string.trip_stop_details)) { editing(stop) })
                        if (index > 0) add(item(stringResource(R.string.trip_move_up)) { move(CityCalls.moveTripStop(stop.id, day, index - 1) edit stop) })
                        if (index + 1 < count) add(item(stringResource(R.string.trip_move_down)) { move(CityCalls.moveTripStop(stop.id, day, index + 1) edit stop) })
                        for (target in 0..trip.days.size) {
                            if (target == day) continue
                            val label = if (target == 0) {
                                stringResource(R.string.trip_move_to_unplanned)
                            } else {
                                stringResource(R.string.trip_move_to_day, stringResource(R.string.trip_day, target))
                            }
                            val end = if (target == 0) trip.unplanned.size else trip.days[target - 1].size
                            add(item(label) { move(CityCalls.moveTripStop(stop.id, target, end) edit stop) })
                        }
                    }
                    entries.forEach { (label, action) ->
                        DropdownMenuItem({ Text(label) }, {
                            open = false
                            action()
                        })
                    }
                    if (day != 0) {
                        DropdownMenuItem(
                            { Text(stringResource(R.string.trip_remove_stop, stop.name), color = MaterialTheme.colorScheme.error) },
                            {
                                open = false
                                move(CityCalls.removeTripStop(stop.id) edit stop)
                            },
                        )
                    }
                }
            }
        },
        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
        modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp).clickable { openInMaps(context, stop.name, stop.lat, stop.lng) },
    ) { Text(stop.name, style = MaterialTheme.typography.titleMedium) }
}

@Composable
private fun RenameDialog(current: String, dismiss: () -> Unit, save: (String) -> Unit) {
    var name by remember { mutableStateOf(current) }
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text(stringResource(R.string.trip_name)) },
        text = {
            OutlinedTextField(name, { name = BlankTrip.limitedName(it) }, singleLine = true, modifier = Modifier.testTag("trip_name"))
        },
        confirmButton = {
            TextButton(
                onClick = { save(name) },
                enabled = name.isNotBlank() && name.length <= BlankTrip.NAME_LIMIT && TripEdit.renamed(name, current),
            ) { Text(stringResource(R.string.city_save)) }
        },
        dismissButton = { TextButton(onClick = dismiss) { Text(stringResource(R.string.city_cancel)) } },
    )
}

@Composable
private fun StopEditor(stop: CityTrip.Stop, dismiss: () -> Unit) {
    val backend = rememberCityBackend()
    val scope = rememberCoroutineScope()
    var time by remember(stop.id) { mutableStateOf(stop.time.orEmpty()) }
    var note by remember(stop.id) { mutableStateOf(stop.note.orEmpty()) }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val valid = TripEdit.validTime(time) && note.length <= 500
    AlertDialog(
        onDismissRequest = { if (!busy) dismiss() },
        title = { Text(stop.name) },
        text = {
            Column {
                OutlinedTextField(
                    time, { time = it }, label = { Text(stringResource(R.string.trip_stop_time)) },
                    singleLine = true, isError = !TripEdit.validTime(time), enabled = !busy,
                    supportingText = if (TripEdit.validTime(time)) null else ({ Text(stringResource(R.string.trip_stop_time_invalid)) }),
                )
                OutlinedTextField(note, { note = it.take(500) }, label = { Text(stringResource(R.string.trip_stop_note)) }, enabled = !busy, minLines = 2)
                if (failed) Text(stringResource(R.string.trip_edit_failed), color = MaterialTheme.colorScheme.error)
            }
        },
        confirmButton = {
            TextButton(enabled = valid && !busy, onClick = {
                busy = true
                scope.launch {
                    try {
                        backend.perform(CityCalls.updateStop(stop, time, note))
                        dismiss()
                    } catch (error: CancellationException) {
                        throw error
                    } catch (_: Exception) {
                        failed = true
                    } finally {
                        busy = false
                    }
                }
            }) { Text(stringResource(R.string.city_save)) }
        },
        dismissButton = { TextButton(onClick = dismiss, enabled = !busy) { Text(stringResource(R.string.city_cancel)) } },
    )
}

private data class StopEdit(val call: ConvexCall, val stop: CityTrip.Stop)

private infix fun ConvexCall.edit(stop: CityTrip.Stop) = StopEdit(this, stop)

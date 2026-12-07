package app.shelvr.save.social

import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import app.shelvr.kit.social.SharedTripsPage
import app.shelvr.kit.social.SocialCalls
import app.shelvr.kit.social.TripsPage
import app.shelvr.save.R
import app.shelvr.save.city.CityScaffold
import app.shelvr.save.city.EmptyState
import app.shelvr.save.city.Loaded
import app.shelvr.save.city.Loading
import app.shelvr.save.city.RetryBox
import app.shelvr.save.city.collect
import app.shelvr.save.city.perform
import app.shelvr.save.city.rememberCityBackend
import app.shelvr.save.city.watch
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.copy
import kotlinx.coroutines.launch

private data class TripsLoad(val cursors: List<String?>, val pages: List<TripsPage>, val failed: Boolean)

private fun tripsLoad(loaded: Map<Int, Pair<String?, Loaded<TripsPage>>>, requested: Int): TripsLoad {
    val cursors = mutableListOf<String?>(null)
    val pages = mutableListOf<TripsPage>()
    while (true) {
        val index = cursors.lastIndex
        when (val entry = loaded[index]?.takeIf { it.first == cursors[index] }?.second) {
            is Loaded.Ready -> pages += entry.value
            is Loaded.Failed -> return TripsLoad(cursors, pages, true)
            else -> return TripsLoad(cursors, pages, false)
        }
        val page = pages.last()
        if (page.isDone || pages.size >= requested || page.continueCursor in cursors) return TripsLoad(cursors, pages, false)
        cursors += page.continueCursor
    }
}

@Composable
fun TripsScreen(open: (String) -> Unit, back: () -> Unit) {
    val backend = rememberCityBackend()
    val scope = rememberCoroutineScope()
    var requested by remember { mutableStateOf(1) }
    var retry by remember { mutableStateOf(0) }
    var removing by remember { mutableStateOf<TripsPage.Trip?>(null) }
    var failed by remember { mutableStateOf(false) }
    val loaded = remember { mutableStateMapOf<Int, Pair<String?, Loaded<TripsPage>>>() }
    val state = tripsLoad(loaded, requested)
    state.cursors.forEachIndexed { index, cursor ->
        key(index, cursor, retry) {
            LaunchedEffect(Unit) { backend.watch<TripsPage>(SocialCalls.trips(cursor)).collect { loaded[index] = cursor to it } }
        }
    }
    val rows = TripsPage.rows(state.pages)
    CityScaffold(stringResource(R.string.navigation_trips), back, actions = {
        IconButton(onClick = { open("/shared-trip-links") }, modifier = Modifier.testTag("trips_links")) {
            Icon(Icons.Filled.DateRange, stringResource(R.string.tripShare_manage))
        }
    }) { padding ->
        LazyColumn(Modifier.fillMaxSize().testTag("trips"), contentPadding = padding) {
            item(key = "new") {
                ListItem(
                    headlineContent = { Text(stringResource(R.string.tripPlanner_planTrip)) },
                    leadingContent = { Icon(Icons.Filled.Add, null, tint = MaterialTheme.colorScheme.primary) },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                    modifier = Modifier.clickable { open("/new-trip") }.testTag("trips_new"),
                )
            }
            items(rows, key = { it.id }) { trip ->
                ListItem(
                    headlineContent = { Text(trip.name ?: copy(R.string.tripPlanner_tripTitle, "city" to trip.city)) },
                    supportingContent = { Text(listOfNotNull(trip.city, trip.startDate).joinToString(" · ")) },
                    leadingContent = { TripCover(trip.cover) },
                    trailingContent = {
                        IconButton(onClick = { removing = trip }) { Icon(Icons.Filled.Delete, stringResource(R.string.tripPlanner_delete)) }
                    },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                    modifier = Modifier.clickable { open("/trip-plan/" + android.net.Uri.encode(trip.id)) }.testTag("trip_row"),
                )
            }
            val last = state.pages.lastOrNull()
            when {
                state.failed -> item(key = "retry") { RetryBox({ retry++ }) }
                last == null -> item(key = "loading") { Loading() }
                !last.isDone -> item(key = "more-" + last.continueCursor) {
                    LaunchedEffect(last.continueCursor) { requested = state.pages.size + 1 }
                    Loading()
                }
                rows.isEmpty() -> item(key = "empty") {
                    EmptyState(Icons.Filled.DateRange, stringResource(R.string.tripPlanner_emptyTitle), stringResource(R.string.tripPlanner_emptyBody))
                }
            }
        }
    }
    removing?.let { trip ->
        AlertDialog(
            onDismissRequest = { removing = null },
            title = { Text(stringResource(R.string.tripPlanner_deleteTitle)) },
            text = { Text(stringResource(R.string.tripPlanner_deleteBody)) },
            confirmButton = {
                TextButton(onClick = {
                    removing = null
                    scope.launch {
                        try {
                            backend.perform(SocialCalls.deleteTrip(trip.id))
                            Analytics.capture("trip_plan_deleted")
                        } catch (error: Exception) {
                            if (error is kotlinx.coroutines.CancellationException) throw error
                            failed = true
                        }
                    }
                }) { Text(stringResource(R.string.tripPlanner_delete), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { removing = null }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
    if (failed) Notice(stringResource(R.string.tripPlanner_deleteFailed)) { failed = false }
}

@Composable
private fun TripCover(base64: String?) {
    val image = remember(base64) {
        base64?.let {
            runCatching {
                val bytes = Base64.decode(it, Base64.DEFAULT)
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                var sample = 1
                while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= COVER_PIXELS) sample *= 2
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })?.asImageBitmap()
            }.getOrNull()
        }
    }
    val shape = RoundedCornerShape(10.dp)
    if (image != null) {
        Image(image, null, contentScale = ContentScale.Crop, modifier = Modifier.size(64.dp).clip(shape))
    } else {
        Box(Modifier.size(64.dp).clip(shape).background(MaterialTheme.colorScheme.surfaceContainerHigh))
    }
}

private const val COVER_PIXELS = 192

@Composable
fun TripLinksScreen(back: () -> Unit) {
    val backend = rememberCityBackend()
    var cursors by remember { mutableStateOf(listOf<String>()) }
    var attempt by remember { mutableStateOf(0) }
    var revoking by remember { mutableStateOf<SharedTripsPage.Trip?>(null) }
    val cursor = cursors.lastOrNull()
    val page by backend.collect<SharedTripsPage>(SocialCalls.sharedTrips(cursor), cursor to attempt)
    CityScaffold(stringResource(R.string.tripShare_manage), back) { padding ->
        when (val state = page) {
            Loaded.Loading -> Loading(Modifier.padding(padding))
            is Loaded.Failed -> RetryBox({ attempt++ }, Modifier.padding(padding))
            is Loaded.Ready -> LazyColumn(Modifier.fillMaxSize().testTag("trip_links"), contentPadding = padding) {
                items(state.value.page, key = { it.id }) { trip ->
                    ListItem(
                        headlineContent = { Text(trip.name ?: trip.city) },
                        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                        modifier = Modifier.clickable { revoking = trip },
                    )
                }
                if (!state.value.isDone) {
                    item(key = "more") { TextButton(onClick = { cursors = cursors + state.value.continueCursor }) { Text(stringResource(R.string.tripShare_more)) } }
                }
                if (cursor != null) {
                    item(key = "back") { TextButton(onClick = { cursors = cursors.dropLast(1) }) { Text(stringResource(R.string.common_back)) } }
                }
            }
        }
    }
    revoking?.let { trip -> TripRevocation(trip) { revoking = null } }
}

@Composable
private fun TripRevocation(trip: SharedTripsPage.Trip, close: () -> Unit) {
    val backend = rememberCityBackend()
    val scope = rememberCoroutineScope()
    var failed by remember { mutableStateOf(false) }
    val token by backend.collect<String?>(SocialCalls.shareToken(trip.id), trip.id)
    val current = (token as? Loaded.Ready)?.value
    AlertDialog(
        onDismissRequest = close,
        title = { Text(trip.name ?: trip.city) },
        text = {
            Column {
                when (token) {
                    Loaded.Loading -> Loading()
                    else -> Text(stringResource(if (current != null) R.string.tripShare_revokeBody else R.string.planGate_body))
                }
                if (failed) Text(stringResource(R.string.errors_tryAgain), color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 8.dp))
            }
        },
        confirmButton = {
            if (current != null) {
                TextButton(onClick = {
                    failed = false
                    scope.launch {
                        try {
                            backend.perform(SocialCalls.revokeShare(trip.id, current))
                            close()
                        } catch (error: Exception) {
                            if (error is kotlinx.coroutines.CancellationException) throw error
                            failed = true
                        }
                    }
                }) { Text(stringResource(R.string.tripShare_revoke), color = MaterialTheme.colorScheme.error) }
            }
        },
        dismissButton = { TextButton(onClick = close) { Text(stringResource(R.string.common_cancel)) } },
    )
}

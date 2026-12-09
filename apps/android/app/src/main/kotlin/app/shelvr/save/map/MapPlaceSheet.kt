package app.shelvr.save.map

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.shelvr.kit.map.MapPlace
import app.shelvr.kit.map.PlaceDayHours
import app.shelvr.kit.map.PlaceKind
import app.shelvr.save.R
import app.shelvr.save.library.LibraryRoute
import app.shelvr.save.platform.copy
import java.time.Instant
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MapPlaceSheet(place: MapPlace, open: (String) -> Unit, onDismiss: () -> Unit) {
    val context = LocalContext.current
    var unavailable by remember { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 16.dp).navigationBarsPadding().semantics { testTagsAsResourceId = true }.testTag("map_place_sheet"),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(place.name, fontSize = 26.sp, fontWeight = FontWeight.Bold, modifier = Modifier.semantics { heading() })
                    val facts = listOfNotNull(place.kinds.firstOrNull()?.let { stringResource(it.label) }, place.city)
                    if (facts.isNotEmpty()) {
                        Text(facts.joinToString(" · "), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                FilledTonalIconButton(onClick = onDismiss, modifier = Modifier.size(44.dp)) {
                    Icon(CloseIcon, contentDescription = stringResource(R.string.common_close))
                }
            }
            place.todayHours?.let { HoursLine(it) }
            Button(
                onClick = { unavailable = !openInMaps(context, place) },
                shape = RoundedCornerShape(15.dp),
                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("map_open_in_maps"),
            ) { Text(stringResource(R.string.plan_openMaps), fontWeight = FontWeight.SemiBold) }
            val source = place.source
            if (source is MapPlace.Source.Saved) {
                OutlinedButton(
                    onClick = {
                        onDismiss()
                        open(LibraryRoute.Item(source.itemId).link)
                    },
                    shape = RoundedCornerShape(15.dp),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("map_open_save"),
                ) { Text(stringResource(R.string.capture_viewSave), fontWeight = FontWeight.SemiBold) }
            }
            if (unavailable) {
                Text(stringResource(R.string.common_unavailable), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

@Composable
private fun HoursLine(hours: PlaceDayHours) {
    val locale = LocalConfiguration.current.locales[0]
    var now by remember { mutableStateOf(Instant.now()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(60_000 - System.currentTimeMillis() % 60_000)
            now = Instant.now()
        }
    }
    val text = when (val display = hours.display(now, locale)) {
        PlaceDayHours.Display.Closed -> stringResource(R.string.map_closedToday)
        PlaceDayHours.Display.AllDay -> stringResource(R.string.map_openAllDay)
        is PlaceDayHours.Display.Ranges -> copy(R.string.map_hoursToday, "hours" to display.text)
        null -> return
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(ClockIcon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(18.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("map_hours"))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MapClusterSheet(places: List<MapPlace>, onPick: (MapPlace) -> Unit, onDismiss: () -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 8.dp).semantics { testTagsAsResourceId = true }.testTag("map_cluster_sheet")) {
            for (place in places) {
                ListItem(
                    headlineContent = { Text(place.name) },
                    supportingContent = place.city?.let { { Text(it) } },
                    modifier = Modifier.fillMaxWidth().clickable { onPick(place) },
                )
            }
            Spacer(Modifier.padding(4.dp))
        }
    }
}

private fun openInMaps(context: Context, place: MapPlace): Boolean {
    val query = Uri.encode("${place.lat},${place.lng}(${place.name})")
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse("geo:${place.lat},${place.lng}?q=$query"))
    return try {
        context.startActivity(intent)
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
}

val PlaceKind.label: Int
    get() = when (this) {
        PlaceKind.FOOD -> R.string.map_kindFood
        PlaceKind.COFFEE -> R.string.map_kindCoffee
        PlaceKind.DESSERT -> R.string.map_kindDessert
        PlaceKind.DRINKS -> R.string.map_kindDrinks
        PlaceKind.DATE_NIGHT -> R.string.map_kindDateNight
        PlaceKind.ACTIVITIES -> R.string.map_kindActivities
        PlaceKind.SHOPPING -> R.string.map_kindShopping
        PlaceKind.STAY -> R.string.map_kindStay
    }

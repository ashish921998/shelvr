package app.shelvr.save.city

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.content.IntentFilter
import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Place
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import app.shelvr.kit.city.CalendarTrip
import app.shelvr.kit.city.CalendarTripDay
import app.shelvr.kit.city.CityCalls
import app.shelvr.kit.city.CityTrip
import app.shelvr.kit.city.PlanCalendar
import app.shelvr.kit.city.PlanDay
import app.shelvr.kit.city.PlanLink
import app.shelvr.kit.city.SavedDatePlan
import app.shelvr.kit.map.MapPlace
import app.shelvr.kit.map.MapRows
import app.shelvr.kit.map.MapVisit
import app.shelvr.kit.map.suggestions
import app.shelvr.save.R
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.copy
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

@Composable
fun CalendarScreen(city: String?, open: (String) -> Unit, actions: @Composable () -> Unit) {
    val backend = rememberCityBackend()
    val scope = rememberCoroutineScope()
    val locale = LocalConfiguration.current.locales[0]
    val today = rememberToday()
    var dayKey by rememberSaveable { mutableStateOf(today.key) }
    val day = PlanDay.parse(dayKey) ?: today
    val week = day.week
    var attempt by remember { mutableIntStateOf(0) }
    val (tripsFrom, tripsTo) = requireNotNull(PlanCalendar.tripRange(week))
    val trips by backend.collect<List<CalendarTrip>>(PlanCalendar.calendarTrips(tripsFrom, tripsTo), Triple("trips", week.first(), attempt))
    val plans by backend.collect<List<SavedDatePlan>>(PlanCalendar.savedDatePlans(week.first(), week.last()), Triple("plans", week.first(), attempt))
    val savedRows by backend.collect<JsonElement>(CityCalls.mapPlaces(), "saved" to attempt)
    val visits by backend.collect<List<MapVisit>>(CityCalls.visits(), "visits" to attempt)
    val saved = remember(savedRows) { savedRows.map(MapRows::saved) }
    var removing by rememberSaveable { mutableStateOf<String?>(null) }
    var removeFailed by remember { mutableStateOf(false) }
    val agenda = PlanCalendar.agenda(day, trips.value.orEmpty(), plans.value.orEmpty())
    val move = { days: Long -> dayKey = day.adding(days).key }

    CityScaffold(stringResource(R.string.navigation_calendar), onBack = null, actions = actions) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(16.dp).testTag("calendar"),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            WeekStrip(week, day, today, locale, { PlanCalendar.agenda(it, trips.value.orEmpty(), plans.value.orEmpty()).isEmpty.not() }, { dayKey = it.key }, move)
            SectionCard(Modifier.testTag("calendar_day")) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { move(-1L) }) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, fullDay(day.adding(-1L), locale)) }
                        Text(
                            fullDay(day, locale),
                            style = MaterialTheme.typography.titleMedium,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.weight(1f).semantics { heading() }.testTag("calendar_day_title"),
                        )
                        IconButton(onClick = { move(1L) }) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, fullDay(day.adding(1L), locale)) }
                    }
                    if (day >= today) {
                        CalendarRow(stringResource(R.string.homePlaces_planDate), null, Icons.Filled.Favorite, true, Modifier.testTag("calendar_plan_date")) {
                            if (city.isNullOrEmpty()) {
                                open("/go-out?date=${day.key}")
                            } else {
                                Analytics.capture("city_plan_started", mapOf("kind" to "date", "from" to "direct"))
                                open("/date-plan?city=${PlanLink.encode(city)}&date=${day.key}")
                            }
                        }
                    }
                    agenda.trips.forEach { tripDay -> TripDayRows(tripDay) { open("/trip-plan/${Uri.encode(tripDay.trip.id)}") } }
                    agenda.plans.forEach { plan -> PlanRows(plan, { open("/city/${Uri.encode(plan.city)}") }) { removing = plan.id } }
                    when {
                        trips is Loaded.Failed || plans is Loaded.Failed -> Retry { attempt++ }
                        trips is Loaded.Loading || plans is Loaded.Loading -> Loading(Modifier.testTag("calendar_loading"))
                        agenda.isEmpty -> {
                            Text(
                                stringResource(R.string.calendar_emptyDay),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                textAlign = TextAlign.Center,
                                modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp).testTag("calendar_empty"),
                            )
                            val places = saved.value
                            val marks = visits.value
                            when {
                                saved is Loaded.Failed || visits is Loaded.Failed -> Retry { attempt++ }
                                places != null && marks != null -> Suggestions(places, marks, city, open)
                            }
                        }
                    }
                }
            }
        }
    }
    removing?.let { id ->
        AlertDialog(
            onDismissRequest = { removing = null },
            text = { Text(stringResource(R.string.tripPlanner_deleteBody)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        removing = null
                        scope.launch {
                            try {
                                backend.perform(PlanCalendar.deleteDatePlan(id))
                            } catch (error: CancellationException) {
                                throw error
                            } catch (_: Exception) {
                                Analytics.capture("date_plan_delete_failed")
                                removeFailed = true
                            }
                        }
                    },
                    modifier = Modifier.testTag("calendar_plan_delete_confirm"),
                ) { Text(stringResource(R.string.common_delete), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { removing = null }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
    if (removeFailed) {
        AlertDialog(
            onDismissRequest = { removeFailed = false },
            title = { Text(stringResource(R.string.errors_tryAgain)) },
            confirmButton = { TextButton(onClick = { removeFailed = false }) { Text(stringResource(R.string.common_close)) } },
        )
    }
}

@Composable
private fun rememberToday(): PlanDay {
    val context = LocalContext.current
    var today by remember { mutableStateOf(PlanDay.today()) }
    DisposableEffect(context) {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                today = PlanDay.today()
            }
        }
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_TIME_TICK)
            addAction(Intent.ACTION_DATE_CHANGED)
            addAction(Intent.ACTION_TIME_CHANGED)
            addAction(Intent.ACTION_TIMEZONE_CHANGED)
        }
        ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        today = PlanDay.today()
        onDispose { context.unregisterReceiver(receiver) }
    }
    return today
}

private fun fullDay(day: PlanDay, locale: Locale): String =
    day.date.format(DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "EEEEMMMMd"), locale))

@Composable
private fun WeekStrip(
    week: List<PlanDay>,
    selected: PlanDay,
    today: PlanDay,
    locale: Locale,
    marked: (PlanDay) -> Boolean,
    select: (PlanDay) -> Unit,
    move: (Long) -> Unit,
) {
    var drag by remember { mutableFloatStateOf(0f) }
    val narrow = remember(locale) { DateTimeFormatter.ofPattern("EEEEE", locale) }
    val number = remember(locale) { DateTimeFormatter.ofPattern("d", locale) }
    SectionCard(
        Modifier.testTag("calendar_week").pointerInput(selected) {
            detectHorizontalDragGestures(
                onDragStart = { drag = 0f },
                onDragEnd = { if (abs(drag) > 24.dp.toPx()) move(if (drag < 0) 7L else -7L) },
            ) { _, amount -> drag += amount }
        },
    ) {
        Row(Modifier.fillMaxWidth().padding(vertical = 12.dp, horizontal = 4.dp)) {
            week.forEach { key ->
                val isSelected = key == selected
                val label = fullDay(key, locale)
                Column(
                    Modifier.weight(1f)
                        .selectable(selected = isSelected, role = Role.Tab) { select(key) }
                        .clearAndSetSemantics { contentDescription = label }
                        .testTag("calendar_day_${key.key}"),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(key.date.format(narrow), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Box(
                        Modifier.size(40.dp).clip(CircleShape)
                            .background(if (isSelected) MaterialTheme.colorScheme.primary else Color.Transparent)
                            .then(if (key == today && !isSelected) Modifier.border(2.dp, MaterialTheme.colorScheme.onSurface, CircleShape) else Modifier),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            key.date.format(number),
                            fontWeight = FontWeight.Bold,
                            color = if (isSelected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                        )
                    }
                    Box(Modifier.size(5.dp).clip(CircleShape).background(if (marked(key)) MaterialTheme.colorScheme.onSurface else Color.Transparent))
                }
            }
        }
    }
}

@Composable
private fun TripDayRows(tripDay: CalendarTripDay, open: () -> Unit) {
    val backend = rememberCityBackend()
    var attempt by remember { mutableIntStateOf(0) }
    val trip by backend.collect<CityTrip?>(CityCalls.cityTrip(tripDay.trip.id), tripDay to attempt)
    val stops = trip.value?.days?.getOrNull(tripDay.day - 1).orEmpty()
    val subtitle = copy(R.string.tripPlanner_dayWithDate, "day" to tripDay.day.toString(), "date" to (tripDay.trip.name ?: tripDay.trip.city))
    Column(Modifier.clickable(onClick = open).testTag("calendar_trip")) {
        if (stops.isEmpty()) {
            CalendarRow(tripDay.trip.name ?: tripDay.trip.city, subtitle, Icons.Filled.DateRange, true, onClick = null)
        } else {
            stops.forEach { stop -> CalendarRow(stop.name, subtitle, Icons.Filled.DateRange, false, onClick = null) }
        }
    }
    if (trip is Loaded.Failed) Retry { attempt++ }
}

@Composable
private fun PlanRows(plan: SavedDatePlan, open: () -> Unit, delete: () -> Unit) {
    Row(Modifier.testTag("calendar_plan"), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).clickable(onClick = open)) {
            plan.stops.forEach { stop ->
                CalendarRow(stop.name, listOfNotNull(stop.area, plan.city).joinToString(" · "), Icons.Filled.Favorite, false, onClick = null)
            }
        }
        IconButton(onClick = delete, modifier = Modifier.testTag("calendar_plan_delete")) {
            Icon(Icons.Filled.Delete, stringResource(R.string.common_delete))
        }
    }
}

@Composable
private fun Suggestions(saved: List<MapPlace>, visits: List<MapVisit>, city: String?, open: (String) -> Unit) {
    val picks = remember(saved, visits, city) { MapPlace.suggestions(saved, visits, city) }
    if (picks.isEmpty()) {
        if (saved.isEmpty()) {
            CalendarRow(stringResource(R.string.addSheet_title), null, Icons.Filled.Add, true, Modifier.testTag("calendar_add_spots")) {
                open("/add-spots")
            }
        }
        return
    }
    val visited = remember(saved, visits) { MapVisit.visitedIds(visits, saved) }
    Text(
        stringResource(R.string.calendar_fromYourSaves),
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 6.dp).semantics { heading() },
    )
    picks.forEach { place ->
        val itemId = (place.source as? MapPlace.Source.Saved)?.itemId ?: return@forEach
        val subtitle = stringResource(if (place.id in visited) R.string.passport_wentNoDate else R.string.passport_wantToGo)
        CalendarRow(place.name, subtitle, Icons.Filled.Place, true, Modifier.testTag("calendar_suggestion"), onClick = { open("/item/$itemId") })
    }
}

@Composable
private fun Retry(retry: () -> Unit) {
    TextButton(onClick = retry, modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp)) { Text(stringResource(R.string.common_retry)) }
}

@Composable
private fun CalendarRow(
    title: String,
    subtitle: String?,
    icon: ImageVector,
    chevron: Boolean,
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)?,
) {
    ListItem(
        headlineContent = { Text(title) },
        supportingContent = if (subtitle != null) {
            { Text(subtitle) }
        } else {
            null
        },
        leadingContent = { Icon(icon, null, tint = MaterialTheme.colorScheme.primary) },
        trailingContent = if (chevron) {
            { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant) }
        } else {
            null
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = modifier.then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier),
    )
}

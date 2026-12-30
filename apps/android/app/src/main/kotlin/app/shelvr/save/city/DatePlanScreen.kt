package app.shelvr.save.city

import android.text.format.DateFormat
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.ThumbUp
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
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
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import app.shelvr.kit.city.CityCalls
import app.shelvr.kit.city.CityDate
import app.shelvr.kit.city.DateStart
import app.shelvr.kit.city.DateWalk
import app.shelvr.kit.city.DateWhen
import app.shelvr.kit.city.EveningStop
import app.shelvr.kit.city.PlanCalendar
import app.shelvr.kit.city.PlanDay
import app.shelvr.kit.city.SavedDatePlan
import app.shelvr.save.R
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.copy
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
internal sealed interface DateState {
    @Serializable
    data class Picking(val failed: Boolean = false, val proRequired: Boolean = false) : DateState

    @Serializable
    data object Planning : DateState

    @Serializable
    data class Planned(val date: CityDate, val walk: DateWalk?, val firstLocked: Boolean) : DateState
}

private val dateSaver = Saver<DateState, String>(
    save = { Json.encodeToString<DateState>(if (it == DateState.Planning) DateState.Picking() else it) },
    restore = { Json.decodeFromString<DateState>(it) },
)

internal class DatePlanning : ViewModel() {
    var running by mutableStateOf(false)
        private set
    var result by mutableStateOf<DateState?>(null)
        private set

    fun start(work: suspend () -> DateState) {
        if (running) return
        running = true
        result = null
        viewModelScope.launch {
            try {
                result = work()
            } finally {
                running = false
            }
        }
    }

    fun consume(): DateState? = result.also { result = null }
}

@Composable
fun DatePlanScreen(city: String, listId: String?, day: PlanDay?, navigator: CityNavigator, openOther: ((String) -> Unit)? = null) {
    val backend = rememberCityBackend()
    val planning = viewModel<DatePlanning>()
    val scope = rememberCoroutineScope()
    val locale = LocalConfiguration.current.locales[0]
    val dayLabel = day?.date?.format(DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "EEEEMMMMd"), locale))
    var plansAttempt by remember { mutableIntStateOf(0) }
    val saving = remember { mutableStateOf(false) }
    val defaultDay = rememberSaveable { PlanDay.today().key }
    val savedStops = remember(day, listId) { mutableStateOf<List<EveningStop>?>(null) }
    val dayPlans = day?.let { backend.collect<List<SavedDatePlan>>(PlanCalendar.savedDatePlans(it, it), it to plansAttempt).value }
    LaunchedEffect(dayPlans, savedStops.value, listId) {
        val pending = savedStops.value ?: return@LaunchedEffect
        if (dayPlans is Loaded.Ready && dayPlans.value.any { it.matches(pending, listId) }) savedStops.value = null
    }
    var state by rememberSaveable(stateSaver = dateSaver) { mutableStateOf<DateState>(DateState.Picking()) }
    var picking by remember { mutableStateOf(false) }
    val kinds = if (listId == null) backend.collect<List<String>>(CityCalls.dateKinds(city), city).value else null
    val noKinds = kinds is Loaded.Ready && kinds.value.isEmpty()
    LaunchedEffect(planning.result) { planning.consume()?.let { state = it } }
    fun generate(kind: String, firstSpot: DateStart? = null) {
        if (planning.running) return
        val owner = backend.userId
        state = DateState.Planning
        Analytics.capture("date_plan_started", mapOf("kind" to kind))
        planning.start {
            val next = try {
                val plan = backend.act<CityDate>(CityCalls.planDate(city, kind, backend.locale, listId, firstSpot, day?.let { DateWhen.on(it) }))
                Analytics.capture(
                    "date_plan_made",
                    mapOf(
                        "kind" to plan.kind,
                        "asked" to kind,
                        "status" to plan.status,
                        "evenings" to plan.evenings.size,
                        "suggested" to plan.stops.count { it.source == "suggested" },
                        "catalog" to plan.stops.count { it.source == "catalog" },
                    ),
                )
                val evening = plan.evenings.firstOrNull()?.takeIf { it.first in plan.stops.indices && it.second in plan.stops.indices }
                DateState.Planned(plan, evening?.let { DateWalk(it, firstLocked = firstSpot != null) }, firstSpot != null)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Analytics.capture("date_plan_failed", mapOf("reason" to error.planningFailure()))
                DateState.Picking(failed = !error.isProRequired(), proRequired = error.isProRequired())
            }
            if (owner != null && backend.userId == owner) next else DateState.Picking()
        }
    }
    CityScaffold(city, navigator.back) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).testTag("date_plan")) {
            dayLabel?.let { label ->
                Row(Modifier.padding(horizontal = 20.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.DateRange, null, tint = MaterialTheme.colorScheme.primary)
                    Text(label, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(start = 8.dp).testTag("date_plan_day"))
                }
            }
            when (val current = if (planning.running) DateState.Planning else state) {
                is DateState.Picking -> if (noKinds) {
                    NoKinds(city, current, { picking = true }, openOther?.let { open -> { open("/add-spots") } })
                } else {
                    KindPicker(current, { picking = true }, ::generate)
                }
                DateState.Planning -> {
                    Loading()
                    Text(
                        stringResource(R.string.date_planning),
                        style = MaterialTheme.typography.titleMedium,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp),
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    )
                }
                is DateState.Planned -> Planned(
                    city,
                    current,
                    { state = current.copy(walk = it) },
                    save = { stops ->
                        if (day != null && dayLabel != null && dayPlans != null) {
                            SaveToDay(city, listId, day, dayLabel, stops, dayPlans, saving, savedStops, scope, current.date.kind, day.key != defaultDay) { plansAttempt++ }
                        }
                    },
                ) {
                    if (current.firstLocked && current.walk == null) picking = true
                    state = DateState.Picking()
                }
            }
        }
    }
    if (picking) {
        FirstSpotSheet(city, listId, { picking = false }) { spot ->
            picking = false
            generate("surprise", spot)
        }
    }
}

@Composable
private fun NoKinds(city: String, state: DateState.Picking, pickFirst: () -> Unit, addSpots: (() -> Unit)?) {
    val backend = rememberCityBackend()
    val starts = backend.collect<List<DateStart>>(CityCalls.dateStarts(city, null), city).value
    val hasStarts = starts is Loaded.Ready && starts.value.isNotEmpty()
    Column(Modifier.fillMaxWidth().padding(16.dp).testTag("date_no_kinds"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        EmptyState(Icons.Filled.Favorite, stringResource(R.string.datePlan_noAnchorTitle), copy(R.string.datePlan_needsSaves, "city" to city))
        if (hasStarts) PrimaryButton(stringResource(R.string.datePlan_pickFirst), pickFirst, Modifier.fillMaxWidth().testTag("date_no_kinds_pick_first"))
        addSpots?.let { add ->
            if (hasStarts) {
                OutlinedButton(onClick = add, modifier = Modifier.fillMaxWidth().testTag("date_no_kinds_add")) { Text(stringResource(R.string.addSheet_title)) }
            } else {
                PrimaryButton(stringResource(R.string.addSheet_title), add, Modifier.fillMaxWidth().testTag("date_no_kinds_add"))
            }
        }
        if (state.failed) Text(stringResource(R.string.date_failed), color = MaterialTheme.colorScheme.error)
        if (state.proRequired) ProRequiredNote()
    }
}

@Composable
private fun KindPicker(state: DateState.Picking, pickFirst: () -> Unit, generate: (String) -> Unit) {
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            ActionCard(stringResource(R.string.date_classic), stringResource(R.string.date_classic_hint), Icons.Filled.Favorite, { generate("classic") })
        }
        item {
            ActionCard(stringResource(R.string.date_lowkey), stringResource(R.string.date_lowkey_hint), Icons.Filled.ThumbUp, { generate("lowkey") })
        }
        item {
            ActionCard(stringResource(R.string.date_surprise), stringResource(R.string.date_surprise_hint), Icons.Filled.Star, { generate("surprise") })
        }
        item {
            ActionCard(stringResource(R.string.date_pick_first), null, Icons.Filled.Place, pickFirst, emphasized = false)
        }
        if (state.failed) {
            item { Text(stringResource(R.string.date_failed), color = MaterialTheme.colorScheme.error) }
        }
        if (state.proRequired) item { ProRequiredNote() }
    }
}

@Composable
private fun Planned(
    city: String,
    planned: DateState.Planned,
    walked: (DateWalk) -> Unit,
    save: @Composable (List<EveningStop>) -> Unit,
    restart: () -> Unit,
) {
    val context = LocalContext.current
    val date = planned.date
    val walk = planned.walk
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (walk != null) {
            item { StopCard(date, walk, true, walked) }
            item { StopCard(date, walk, false, walked) }
            item {
                val intro = stringResource(R.string.date_share_intro, city)
                val first = date.stops[walk.evening.first].name
                val second = date.stops[walk.evening.second].name
                PrimaryButton(stringResource(R.string.date_send), {
                    Analytics.capture("date_plan_sent")
                    shareText(context, listOf(intro, first, second).joinToString("\n"))
                })
            }
            item { save(listOf(date.stops[walk.evening.first], date.stops[walk.evening.second])) }
        } else {
            item {
                val noPair = date.status == "no_pair"
                val title = when {
                    planned.firstLocked -> R.string.date_try_another_first
                    noPair -> R.string.date_no_pair_title
                    else -> R.string.date_no_anchor_title
                }
                val body = when {
                    planned.firstLocked -> stringResource(R.string.date_first_unavailable)
                    noPair -> stringResource(R.string.date_no_pair_body, city)
                    date.kind == "classic" -> stringResource(R.string.date_no_anchor_classic, city)
                    else -> stringResource(R.string.date_no_anchor_lowkey, city)
                }
                EmptyState(Icons.Filled.LocationOn, stringResource(title), body)
            }
        }
        item {
            OutlinedButton(onClick = restart, modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(if (planned.firstLocked && walk == null) R.string.date_pick_first else R.string.date_change_kind))
            }
        }
    }
}

@Composable
private fun StopCard(date: CityDate, walk: DateWalk, first: Boolean, walked: (DateWalk) -> Unit) {
    val context = LocalContext.current
    val stop: EveningStop = date.stops[if (first) walk.evening.first else walk.evening.second]
    val next = walk.next(date, first)
    SectionCard(Modifier.testTag(if (first) "date_first" else "date_second")) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(stop.name, style = MaterialTheme.typography.headlineSmall, fontFamily = FontFamily.Serif)
            if (stop.source == "catalog") {
                Text(stringResource(R.string.firstPlan_suggested), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            stop.why?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            TextButton(onClick = {
                Analytics.capture("date_plan_stop_opened", mapOf("source" to stop.source, "action" to "maps"))
                openInMaps(context, stop.name, stop.lat, stop.lng)
            }) {
                Icon(Icons.Filled.LocationOn, null)
                Text(stringResource(R.string.plan_open_maps), Modifier.padding(start = 6.dp))
            }
            if (next != null) {
                TextButton(onClick = {
                    Analytics.capture("date_plan_swapped", mapOf("slot" to if (first) "first" else "second", "swapped" to true))
                    walked(next)
                }) {
                    Icon(Icons.Filled.Refresh, null)
                    Text(stringResource(R.string.date_change_for, stop.name), Modifier.padding(start = 6.dp))
                }
            }
        }
    }
}

@Composable
private fun SaveToDay(
    city: String,
    listId: String?,
    day: PlanDay,
    label: String,
    stops: List<EveningStop>,
    plans: Loaded<List<SavedDatePlan>>,
    savingState: MutableState<Boolean>,
    savedStops: MutableState<List<EveningStop>?>,
    scope: CoroutineScope,
    kind: String,
    dayChosen: Boolean,
    retry: () -> Unit,
) {
    val backend = rememberCityBackend()
    var saving by savingState
    var failed by remember(stops) { mutableStateOf(false) }
    val saved = savedStops.value == stops
    val confirmed = plans is Loaded.Ready && plans.value.any { it.matches(stops, listId) }
    when (plans) {
        Loaded.Loading -> Unit
        is Loaded.Failed -> TextButton(onClick = retry) { Text(stringResource(R.string.common_retry)) }
        is Loaded.Ready -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (saved || confirmed) {
                Row(Modifier.padding(horizontal = 8.dp, vertical = 12.dp).testTag("date_saved_to_day"), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.CheckCircle, null, tint = MaterialTheme.colorScheme.primary)
                    Text(copy(R.string.datePlan_savedToDay, "day" to label), Modifier.padding(start = 8.dp))
                }
            } else {
                OutlinedButton(
                    enabled = !saving,
                    modifier = Modifier.fillMaxWidth().testTag("date_save_to_day"),
                    onClick = {
                        saving = true
                        failed = false
                        scope.launch {
                            try {
                                backend.mutate<String>(PlanCalendar.saveDatePlan(city, day, stops, listId))
                                Analytics.capture("date_plan_saved", mapOf("kind" to kind, "stops" to stops.size, "day_chosen" to dayChosen))
                                savedStops.value = stops
                            } catch (error: CancellationException) {
                                throw error
                            } catch (error: Exception) {
                                Analytics.capture("date_plan_save_failed", mapOf("reason" to error.planningFailure()))
                                failed = true
                            } finally {
                                saving = false
                            }
                        }
                    },
                ) {
                    Icon(Icons.Filled.DateRange, null)
                    Text(copy(R.string.datePlan_saveToDay, "day" to label), Modifier.padding(start = 8.dp))
                }
            }
            if (failed) Text(stringResource(R.string.datePlan_saveFailed), color = MaterialTheme.colorScheme.error)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FirstSpotSheet(city: String, listId: String?, dismiss: () -> Unit, choose: (DateStart) -> Unit) {
    val backend = rememberCityBackend()
    var attempt by remember { mutableIntStateOf(0) }
    val starts by backend.collect<List<DateStart>>(CityCalls.dateStarts(city, listId), Triple(city, listId, attempt))
    ModalBottomSheet(onDismissRequest = dismiss) {
        Column(Modifier.navigationBarsPadding()) {
            Text(stringResource(R.string.date_pick_first), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 20.dp))
            when (val loaded = starts) {
                Loaded.Loading -> Loading()
                is Loaded.Failed -> RetryBox({ attempt++ })
                is Loaded.Ready -> if (loaded.value.isEmpty()) {
                    Text(stringResource(R.string.date_first_unavailable), modifier = Modifier.padding(20.dp))
                } else {
                    LazyColumn {
                        items(loaded.value) { spot ->
                            ListItem(
                                leadingContent = { Icon(Icons.Filled.Place, null, tint = MaterialTheme.colorScheme.primary) },
                                modifier = Modifier.clickable { choose(spot) },
                            ) { Text(spot.name) }
                        }
                    }
                }
            }
        }
    }
}

package app.shelvr.save.city

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import app.shelvr.kit.city.CityCalls
import app.shelvr.kit.city.CitySave
import app.shelvr.kit.city.GoOutPlace
import app.shelvr.kit.city.PlanDay
import app.shelvr.save.R
import app.shelvr.save.chipCheck
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.copy
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
private data class GoOutList(val places: List<GoOutPlace>)

@Composable
fun GoOutScreen(city: String, listId: String?, from: String, navigator: CityNavigator) {
    var picking by rememberSaveable { mutableStateOf(false) }
    var opened by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (!opened) {
            opened = true
            Analytics.capture("go_out_opened", mapOf("shared" to (listId != null), "from" to from))
        }
    }
    val title = stringResource(if (picking) R.string.go_out_question else R.string.plan_go_out)
    BackHandler(enabled = picking) { picking = false }
    CityScaffold(title, { if (picking) picking = false else navigator.back() }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            if (picking) {
                SpotPicker(city, listId)
            } else {
                PlanCards(city, listId, from, navigator) { picking = true }
            }
        }
    }
}

@Composable
private fun PlanCards(city: String, listId: String?, from: String, navigator: CityNavigator, pick: () -> Unit) {
    var choosingDay by rememberSaveable { mutableStateOf(false) }
    fun start(day: PlanDay?, chosen: String) {
        Analytics.capture("city_plan_started", mapOf("kind" to if (day == null) "trip" else "date", "when" to chosen, "from" to from))
        navigator.open(
            when {
                day != null -> CityRoute.DatePlan(city, listId, day.key)
                listId == null -> CityRoute.BlankTrip(city)
                else -> CityRoute.NewTrip(city, listId)
            },
        )
    }
    LazyColumn(Modifier.testTag("go_out"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Column(Modifier.padding(bottom = 6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(stringResource(R.string.plan_whenTitle), style = MaterialTheme.typography.headlineSmall, fontFamily = FontFamily.Serif)
                Text(copy(R.string.plan_whenBody, "city" to city), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        item {
            ActionCard(stringResource(R.string.plan_whenTonight), stringResource(R.string.homePlaces_planDateHint), Icons.Filled.Favorite, {
                start(PlanDay.today(), "tonight")
            }, Modifier.testTag("go_out_tonight"))
        }
        item {
            ActionCard(stringResource(R.string.plan_whenDay), stringResource(R.string.plan_whenDayDetail), Icons.Filled.DateRange, {
                choosingDay = true
            }, Modifier.testTag("go_out_pick_day"))
        }
        item {
            ActionCard(stringResource(R.string.plan_whenDays), stringResource(R.string.goOut_tripDetail), Icons.Filled.Place, {
                start(null, "days")
            }, Modifier.testTag("go_out_days"))
        }
        item {
            ActionCard(
                stringResource(R.string.go_out_quick_pick),
                stringResource(R.string.go_out_quick_pick_body),
                Icons.Filled.Refresh,
                pick,
                Modifier.padding(top = 4.dp),
                emphasized = false,
            )
        }
    }
    if (choosingDay) {
        val today = PlanDay.today().date
        DateDialog(today, today, null, { choosingDay = false }) { day ->
            choosingDay = false
            start(PlanDay(day), "day")
        }
    }
}

@Composable
private fun SpotPicker(city: String, listId: String?) {
    val backend = rememberCityBackend()
    val context = LocalContext.current
    var attempt by remember { mutableIntStateOf(0) }
    val mapped by if (listId != null) {
        val list by backend.collect<GoOutList?>(CityCalls.goOutList(listId), listId to attempt)
        remember(list) { mutableStateOf(list.map { it?.places.orEmpty() }) }
    } else {
        backend.collect<List<GoOutPlace>>(CityCalls.mapPlaces(), attempt)
    }
    val needsSaves = listId == null && city.isNotEmpty()
    val saves by if (needsSaves) backend.collect<List<CitySave>>(CityCalls.citySaves(city), city to attempt) else remember { mutableStateOf(Loaded.Ready(emptyList())) }
    var kind by rememberSaveable { mutableStateOf<String?>(null) }
    var current by rememberSaveable(stateSaver = goOutSaver) { mutableStateOf<GoOutPlace?>(null) }
    val all = mapped.value
    val citySaves = saves.value
    val places = when {
        all == null -> null
        needsSaves && all.any { it.city == null } && citySaves == null -> null
        else -> remember(all, citySaves) { GoOutPlace.distinct(all, city, citySaves.orEmpty()) }
    }
    if (mapped is Loaded.Failed || (needsSaves && saves is Loaded.Failed)) {
        RetryBox({ attempt++ })
        return
    }
    if (places == null) {
        Loading()
        return
    }
    val candidates = places.filter { it.matches(kind) }
    LazyColumn(Modifier.testTag("go_out_pick"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        item {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                item {
                    FilterChip(kind == null, { kind = null; current = null }, { Text(stringResource(R.string.go_out_any)) }, leadingIcon = chipCheck(kind == null))
                }
                items(GoOutPlace.KINDS) { value ->
                    FilterChip(kind == value, { kind = value; current = null }, { Text(stringResource(kindLabel(value))) }, leadingIcon = chipCheck(kind == value))
                }
            }
        }
        current?.takeIf { it in candidates }?.let { spot ->
            item {
                SectionCard {
                    Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
                        Text(spot.name, style = MaterialTheme.typography.headlineMedium, fontFamily = FontFamily.Serif)
                        TextButton(onClick = { openInMaps(context, spot.name, spot.lat, spot.lng) }) {
                            Icon(Icons.Filled.LocationOn, null)
                            Text(stringResource(R.string.plan_open_maps), Modifier.padding(start = 6.dp))
                        }
                    }
                }
            }
        }
        item {
            PrimaryButton(
                stringResource(if (current == null) R.string.go_out_roll else R.string.go_out_roll_again),
                { current = GoOutPlace.rolled(candidates, current) },
                Modifier.testTag("go_out_roll"),
                enabled = candidates.isNotEmpty(),
            )
        }
        if (candidates.isEmpty()) {
            item {
                Text(
                    stringResource(R.string.plan_empty_title),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
}

private fun kindLabel(kind: String) = when (kind) {
    "food" -> R.string.kind_food
    "drinks" -> R.string.kind_drinks
    "activities" -> R.string.kind_activities
    else -> R.string.kind_shopping
}

private val goOutSaver = Saver<GoOutPlace?, String>(
    save = { Json.encodeToString(it) },
    restore = { Json.decodeFromString<GoOutPlace?>(it) },
)

package app.shelvr.save.city

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import app.shelvr.kit.city.BlankTrip
import app.shelvr.kit.city.CityCalls
import app.shelvr.kit.city.TripPlanResult
import app.shelvr.save.R
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

private val INTERESTS = listOf("food", "coffee", "drinks", "culture", "sights", "outdoors", "shopping")
private val PACES = listOf("easy", "balanced", "packed")

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NewTripScreen(city: String, listId: String?, navigator: CityNavigator) {
    val backend = rememberCityBackend()
    val scope = rememberCoroutineScope()
    var days by rememberSaveable { mutableIntStateOf(3) }
    var pace by rememberSaveable { mutableStateOf("balanced") }
    var interests by rememberSaveable { mutableStateOf(listOf("food", "coffee", "sights")) }
    var dated by rememberSaveable { mutableStateOf(false) }
    var start by rememberSaveable { mutableStateOf(LocalDate.now().toString()) }
    var stay by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var pickingDate by remember { mutableStateOf(false) }
    val empty = stringResource(R.string.trip_empty_result, city)
    val retry = stringResource(R.string.city_retry_soon)
    val pro = stringResource(R.string.city_pro_required)
    CityScaffold(stringResource(R.string.trip_title, city), navigator.back) { padding ->
        LazyColumn(
            Modifier.fillMaxSize().padding(padding).testTag("new_trip"),
            contentPadding = PaddingValues(20.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            item { DayStepper(days, 1..BlankTrip.MAX_DAYS, !busy) { days = it } }
            item {
                Label(stringResource(R.string.trip_pace))
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                    PACES.forEachIndexed { index, value ->
                        SegmentedButton(
                            selected = pace == value,
                            onClick = { pace = value },
                            enabled = !busy,
                            shape = SegmentedButtonDefaults.itemShape(index, PACES.size),
                        ) { Text(stringResource(paceLabel(value))) }
                    }
                }
            }
            item {
                Label(stringResource(R.string.trip_interests))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    INTERESTS.forEach { value ->
                        val on = value in interests
                        FilterChip(
                            selected = on,
                            enabled = !busy,
                            onClick = {
                                interests = if (on && interests.size > 1) interests - value else if (!on) interests + value else interests
                            },
                            label = { Text(stringResource(interestLabel(value))) },
                        )
                    }
                }
            }
            item {
                SectionCard {
                    ListItem(
                        trailingContent = { Switch(dated, { dated = it }, enabled = !busy) },
                        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
                    ) { Text(stringResource(R.string.trip_dates)) }
                    if (dated) {
                        ListItem(
                            trailingContent = {
                                TextButton(onClick = { pickingDate = true }, enabled = !busy) { Text(formatDate(LocalDate.parse(start))) }
                            },
                            colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
                        ) { Text(stringResource(R.string.trip_start_date)) }
                    }
                }
            }
            item {
                OutlinedTextField(stay, { stay = it }, Modifier.fillMaxWidth(), enabled = !busy, singleLine = true, label = {
                    Text(stringResource(R.string.trip_stay_placeholder))
                })
            }
            item {
                if (busy) {
                    Loading()
                } else {
                    PrimaryButton(stringResource(R.string.trip_start), {
                        busy = true
                        message = null
                        scope.launch {
                            try {
                                val result = backend.act<TripPlanResult>(
                                    CityCalls.planTrip(
                                        city, days, pace, INTERESTS.filter { it in interests },
                                        if (dated) LocalDate.parse(start) else null, stay.trim(), backend.locale, listId,
                                    ),
                                )
                                val id = result.tripId
                                if (id != null) navigator.openLink("/trip-plan/$id", replacing = true) else message = empty
                            } catch (error: CancellationException) {
                                throw error
                            } catch (error: Exception) {
                                message = if (error.isProRequired()) pro else retry
                            } finally {
                                busy = false
                            }
                        }
                    }, Modifier.testTag("trip_generate"))
                }
            }
            message?.let { item { Text(it, color = MaterialTheme.colorScheme.error) } }
        }
    }
    if (pickingDate) {
        DateDialog(LocalDate.parse(start), LocalDate.now(), null, { pickingDate = false }) {
            start = it.toString()
            pickingDate = false
        }
    }
}

@Composable
fun Label(text: String) {
    Text(text, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 8.dp))
}

@Composable
fun DayStepper(value: Int, range: IntRange, enabled: Boolean, change: (Int) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(stringResource(R.string.trip_how_many_days), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
        val fewer = stringResource(R.string.trip_fewer_days)
        val more = stringResource(R.string.trip_more_days)
        FilledTonalIconButton(
            onClick = { change(value - 1) },
            enabled = enabled && value > range.first,
            modifier = Modifier.clearAndSetSemantics { contentDescription = fewer },
        ) {
            Text("−", style = MaterialTheme.typography.titleLarge)
        }
        Text("$value", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 12.dp).testTag("day_count"))
        FilledTonalIconButton(onClick = { change(value + 1) }, enabled = enabled && value < range.last) {
            Icon(Icons.Filled.Add, more)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DateDialog(initial: LocalDate, earliest: LocalDate?, latest: LocalDate?, dismiss: () -> Unit, choose: (LocalDate) -> Unit) {
    val state = rememberDatePickerState(
        initialSelectedDateMillis = initial.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
        selectableDates = object : androidx.compose.material3.SelectableDates {
            override fun isSelectableDate(utcTimeMillis: Long): Boolean {
                val day = Instant.ofEpochMilli(utcTimeMillis).atZone(ZoneOffset.UTC).toLocalDate()
                return (earliest == null || !day.isBefore(earliest)) && (latest == null || !day.isAfter(latest))
            }
        },
    )
    DatePickerDialog(
        onDismissRequest = dismiss,
        confirmButton = {
            TextButton(onClick = {
                state.selectedDateMillis?.let { choose(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()) }
            }) { Text(stringResource(R.string.city_done)) }
        },
        dismissButton = { TextButton(onClick = dismiss) { Text(stringResource(R.string.city_cancel)) } },
    ) { DatePicker(state) }
}

fun formatDate(date: LocalDate): String = date.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM))

private fun paceLabel(value: String) = when (value) {
    "easy" -> R.string.trip_pace_easy
    "packed" -> R.string.trip_pace_packed
    else -> R.string.trip_pace_balanced
}

private fun interestLabel(value: String) = when (value) {
    "food" -> R.string.trip_interest_food
    "coffee" -> R.string.trip_interest_coffee
    "drinks" -> R.string.trip_interest_drinks
    "culture" -> R.string.trip_interest_culture
    "sights" -> R.string.trip_interest_sights
    "outdoors" -> R.string.trip_interest_outdoors
    else -> R.string.trip_interest_shopping
}

package app.shelvr.save.city

import android.icu.text.MeasureFormat
import android.icu.text.NumberFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import android.text.format.DateFormat
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.shelvr.kit.city.CityTrip
import app.shelvr.kit.city.TripClock
import app.shelvr.kit.city.TripDayTimeline
import app.shelvr.kit.city.TripDistance
import app.shelvr.kit.city.TripDistanceUnit
import app.shelvr.kit.city.TripLeg
import app.shelvr.kit.city.TripTimeline
import app.shelvr.kit.city.TripTimelineStop
import app.shelvr.kit.city.TripTravelMode
import app.shelvr.kit.city.emoji
import app.shelvr.save.R
import app.shelvr.save.library.ShelvrIcons
import app.shelvr.save.platform.copy
import java.util.Locale

private object TripCard {
    val photo = 52.dp
    val inset = 10.dp
    val shape = RoundedCornerShape(16.dp)
    val tile = RoundedCornerShape(12.dp)
}

private val lightDays = listOf(0xFFC25100, 0xFF15803D, 0xFF7A45C9, 0xFF8F6B00, 0xFF2563C9).map { Color(it) }
private val darkDays = listOf(0xFFE8833A, 0xFF3FAE62, 0xFFA98BF0, 0xFFE3C24A, 0xFF6F9CF5).map { Color(it) }

@Composable
private fun darkTheme(): Boolean = MaterialTheme.colorScheme.background.luminance() < 0.5f

@Composable
fun tripDayColor(day: Int): Color {
    if (day < 1) return MaterialTheme.colorScheme.onSurfaceVariant
    val colors = if (darkTheme()) darkDays else lightDays
    return colors[(day - 1) % colors.size]
}

@Composable
fun onTripDayColor(): Color = if (darkTheme()) Color(0xFF191510) else Color.White

@Composable
fun rememberTripClock(): TripClock {
    val context = LocalContext.current
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val hours24 = DateFormat.is24HourFormat(context)
    return remember(locale, hours24) { TripClock(DateFormat.getBestDateTimePattern(locale, if (hours24) "Hm" else "hm"), locale) }
}

@Composable
private fun locale(): Locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()

private fun lengthText(minutes: Int, locale: Locale): String {
    val format = MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.NARROW)
    val hours = minutes / 60
    val rest = minutes % 60
    return when {
        hours == 0 -> format.format(Measure(rest, MeasureUnit.MINUTE))
        rest == 0 -> format.format(Measure(hours, MeasureUnit.HOUR))
        else -> format.formatMeasures(Measure(hours, MeasureUnit.HOUR), Measure(rest, MeasureUnit.MINUTE))
    }
}

private fun distanceText(km: Double, locale: Locale): String {
    val road = TripDistance.road(km, locale)
    val number = NumberFormat.getInstance(locale).apply { maximumFractionDigits = 1 }
    val unit = if (road.unit == TripDistanceUnit.MILES) MeasureUnit.MILE else MeasureUnit.KILOMETER
    return MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.SHORT, number).format(Measure(road.value, unit))
}

@Composable
fun TripDayHeading(title: String, day: Int, timeline: TripDayTimeline?, count: Int) {
    val locale = locale()
    Column(Modifier.padding(top = 20.dp, bottom = 8.dp, start = 4.dp).semantics(mergeDescendants = true) {}) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (timeline != null) Box(Modifier.size(10.dp).background(tripDayColor(day), CircleShape))
            Text(title, style = MaterialTheme.typography.titleLarge, fontFamily = FontFamily.Serif)
        }
        if (timeline != null && count > 0) {
            val places = copy(R.plurals.passport_placesCount, count)
            val summary = if (timeline.km < TripTimeline.SHOWN_KM) places else distanceText(timeline.km, locale) + " · " + places
            Text(
                summary,
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag("trip_day_summary"),
            )
            if (timeline.lateCount > 0) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Icon(Icons.Filled.Warning, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.primary)
                    Text(
                        copy(R.plurals.tripTimeline_runsLate, timeline.lateCount),
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
        }
    }
}

@Composable
fun TripGap(timing: TripTimelineStop, day: Int, clock: TripClock) {
    val leg = timing.leg
    val free = timing.wait >= TripTimeline.SHOWN_WAIT
    if (leg == null && !free) return
    Row(
        Modifier.fillMaxWidth().padding(start = TripCard.inset).semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        val color = tripDayColor(day)
        Canvas(Modifier.width(TripCard.photo).height(30.dp)) {
            drawLine(
                color,
                Offset(size.width / 2, 2.dp.toPx()),
                Offset(size.width / 2, size.height - 2.dp.toPx()),
                strokeWidth = 3.dp.toPx(),
                cap = StrokeCap.Round,
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(0.1f, 7.dp.toPx())),
            )
        }
        if (leg != null) LegChip(leg)
        if (free) {
            val label = copy(R.string.tripTimeline_freeTime, "clock" to clock.time(timing.start))
            Row(
                Modifier.clearAndSetSemantics { contentDescription = label },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(ShelvrIcons.Cafe, null, Modifier.size(14.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun LegChip(leg: TripLeg) {
    val time = lengthText(leg.minutes, locale())
    val walk = leg.mode == TripTravelMode.WALK
    val label = copy(if (walk) R.string.tripTimeline_walk else R.string.tripTimeline_ride, "time" to time)
    Row(
        Modifier
            .clearAndSetSemantics { contentDescription = label }
            .background(MaterialTheme.colorScheme.surfaceContainerLowest, CircleShape)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape)
            .padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(if (walk) ShelvrIcons.Walk else ShelvrIcons.Car, null, Modifier.size(12.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(time, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
fun TripStopCard(
    stop: CityTrip.Stop,
    day: Int,
    number: Int,
    timing: TripTimelineStop?,
    clock: TripClock,
    open: () -> Unit,
    actions: @Composable () -> Unit,
) {
    val timed = timing != null && !timing.missed
    val setTime = TripTimeline.clock(stop.time)?.let(clock::time) ?: stop.time
    val meta = (if (timed) listOf(stop.area) else listOf(setTime, stop.area)).filterNotNull().joinToString(" · ")
    Row(
        Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp)
            .clip(TripCard.shape)
            .background(MaterialTheme.colorScheme.surfaceContainerLowest)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, TripCard.shape)
            .clickable(onClick = open)
            .padding(start = TripCard.inset, top = TripCard.inset, bottom = TripCard.inset)
            .testTag("trip_stop"),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        StopPhoto(stop, day, number)
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(stop.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            if (timing != null) StopTime(timing, clock)
            if (meta.isNotEmpty()) {
                Text(meta, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            stop.why?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2) }
            stop.note?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary) }
        }
        Box(Modifier.offset(y = (-4).dp)) { actions() }
    }
}

@Composable
private fun StopPhoto(stop: CityTrip.Stop, day: Int, number: Int) {
    val color = tripDayColor(day)
    Box(Modifier.size(TripCard.photo).clearAndSetSemantics {}) {
        val emoji = stop.emoji
        Box(
            Modifier.size(TripCard.photo).clip(TripCard.tile)
                .background(if (emoji != null) color.copy(alpha = 0.22f) else MaterialTheme.colorScheme.surfaceContainerHigh),
            contentAlignment = Alignment.Center,
        ) {
            if (emoji != null) {
                Text(emoji, style = MaterialTheme.typography.headlineSmall)
            } else {
                Icon(Icons.Filled.Place, null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurface)
            }
        }
        Box(
            Modifier.offset((-6).dp, (-6).dp).size(22.dp)
                .background(color, CircleShape)
                .border(2.dp, MaterialTheme.colorScheme.surfaceContainerLowest, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Text(number.toString(), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, color = onTripDayColor())
        }
    }
}

@Composable
private fun StopTime(timing: TripTimelineStop, clock: TripClock) {
    val warn = timing.warns
    val color = if (warn) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface
    val warning = if (timing.late) R.string.tripTimeline_late else R.string.tripTimeline_missed
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Icon(
            if (warn) Icons.Filled.Warning else ShelvrIcons.Clock,
            if (warn) copy(warning) else null,
            Modifier.size(14.dp),
            tint = color,
        )
        Text(
            timing.timeRange(clock),
            style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
            fontWeight = FontWeight.SemiBold,
            color = color,
            modifier = Modifier.testTag("trip_stop_time"),
        )
    }
}

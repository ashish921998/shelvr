package app.shelvr.kit.map

import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlinx.serialization.KSerializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

data class PlaceDayHours(
    val localDate: String,
    val timeZone: String,
    val intervals: List<Range>,
) {
    data class Range(val opensMinute: Int, val closesMinute: Int) {
        val valid: Boolean
            get() = opensMinute in 0 until DAY && closesMinute > opensMinute && closesMinute <= opensMinute + DAY
    }

    sealed interface Display {
        data object Closed : Display

        data object AllDay : Display

        data class Ranges(val text: String) : Display
    }

    fun display(now: Instant, locale: Locale): Display? {
        val zone = runCatching { ZoneId.of(timeZone) }.getOrNull() ?: return null
        if (localDate != LocalDate.ofInstant(now, zone).toString() || !intervals.all { it.valid }) return null
        if (intervals.isEmpty()) return Display.Closed
        if (intervals.size == 1 && intervals[0].opensMinute == 0 && intervals[0].closesMinute == DAY) return Display.AllDay
        val format = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale)
        fun time(minute: Int) = LocalTime.ofSecondOfDay((minute % DAY) * 60L).format(format)
        val text = intervals.sortedBy { it.opensMinute }.joinToString(" · ") {
            time(it.opensMinute) + "–" + time(it.closesMinute)
        }
        return Display.Ranges(text)
    }

    companion object {
        private const val DAY = 1_440

        fun parse(element: JsonElement): PlaceDayHours? {
            val fields = element as? JsonObject ?: return null
            val localDate = fields.text("localDate") ?: return null
            val timeZone = fields.text("timeZone") ?: return null
            val intervals = (fields["intervals"] as? JsonArray ?: return null).map { interval ->
                val range = interval as? JsonObject ?: return null
                Range(range.minute("opensMinute") ?: return null, range.minute("closesMinute") ?: return null)
            }
            return PlaceDayHours(localDate, timeZone, intervals)
        }

        private fun JsonObject.text(key: String): String? =
            (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

        private fun JsonObject.minute(key: String): Int? {
            val value = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull ?: return null
            return value.toInt().takeIf { it.toDouble() == value }
        }
    }
}

internal object LenientHoursSerializer : KSerializer<PlaceDayHours?> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): PlaceDayHours? =
        PlaceDayHours.parse((decoder as JsonDecoder).decodeJsonElement())

    override fun serialize(encoder: Encoder, value: PlaceDayHours?) {
        throw UnsupportedOperationException()
    }
}

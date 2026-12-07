package app.shelvr.kit.pro

import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import kotlin.math.roundToLong

data class PaywallProduct(
    val id: String,
    val freeTrial: TrialPeriod?,
    val period: TrialPeriod?,
    val currencyCode: String?,
    val formattedPrice: String,
)

data class TrialPeriod(val unit: TrialUnit, val count: Int)

object PaywallVariables {
    fun build(
        products: List<PaywallProduct>,
        eligible: Set<String>,
        now: Instant,
        zone: ZoneId,
        formatDay: (Instant) -> String,
        trialOffer: (product: PaywallProduct) -> String?,
    ): Map<String, String> {
        val variables = linkedMapOf<String, String>()
        val trials = products.mapNotNull { it.freeTrial }
        val first = trials.firstOrNull()
        val dates = if (first != null && trials.all { it == first }) TrialDates.of(now, first.unit, first.count, zone) else null
        if (dates != null) {
            val reminder = dates.reminder ?: dates.end.minusSeconds(2 * 86_400L)
            for ((name, date) in listOf("trial_today" to dates.start, "trial_day5" to reminder, "trial_day7" to dates.end)) {
                variables[name] = " · " + formatDay(date)
            }
            variables["trial_remind_date"] = formatDay(reminder)
            for ((name, date) in listOf("trial_remind_day" to reminder, "trial_end_day" to dates.end)) {
                variables[name] = (Duration.between(dates.start, date).seconds / 86_400.0).roundToLong().toString()
            }
        }
        val annual = products.firstOrNull {
            it.id in eligible && it.period == TrialPeriod(TrialUnit.YEAR, 1) && it.freeTrial != null && it.currencyCode != null
        }
        annual?.let { product -> trialOffer(product)?.let { variables["trial_offer"] = it } }
        return variables
    }
}

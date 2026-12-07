package app.shelvr.save.pro

import android.content.Context
import android.text.format.DateFormat
import app.shelvr.kit.AppEnvironment
import app.shelvr.kit.pro.PaywallAttempt
import app.shelvr.kit.pro.PaywallEligibility
import app.shelvr.kit.pro.PaywallFunnel
import app.shelvr.kit.pro.PaywallProduct
import app.shelvr.kit.pro.PaywallVariables
import app.shelvr.kit.pro.TrialPeriod
import app.shelvr.kit.pro.TrialUnit
import app.shelvr.save.BuildConfig
import app.shelvr.save.R
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.copy
import com.revenuecat.purchases.CustomerInfo
import com.revenuecat.purchases.Offering
import com.revenuecat.purchases.Purchases
import com.revenuecat.purchases.PurchasesConfiguration
import com.revenuecat.purchases.awaitLogIn
import com.revenuecat.purchases.awaitOfferings
import com.revenuecat.purchases.models.Period
import com.revenuecat.purchases.models.StoreProduct
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Currency
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

object Pro {
    val funnel = PaywallFunnel()

    fun capture(event: String, properties: Map<String, Any> = emptyMap()) = Analytics.capture(event, properties)

    fun captureAll(events: List<Pair<String, Map<String, Any>>>) = events.forEach { (event, properties) -> capture(event, properties) }
}

class BillingUnavailable : Exception()

object BillingIdentity {
    private val lock = Mutex()

    suspend fun select(context: Context, userId: String, environment: AppEnvironment) = lock.withLock {
        withContext(NonCancellable + Dispatchers.IO) { switchTo(context, userId, environment) }
    }

    private suspend fun switchTo(context: Context, userId: String, environment: AppEnvironment) {
        val key = BuildConfig.REVENUECAT_KEY
        val prefix = if (environment.variant == AppEnvironment.Variant.DEVELOPMENT) "test_" else "goog_"
        if (!key.startsWith(prefix)) throw BillingUnavailable()
        if (!Purchases.isConfigured) {
            Purchases.configure(PurchasesConfiguration.Builder(context.applicationContext, key).appUserID(userId).build())
        } else if (Purchases.sharedInstance.appUserID != userId) {
            Purchases.sharedInstance.awaitLogIn(userId)
        }
    }

    val appUserId: String? get() = if (Purchases.isConfigured) Purchases.sharedInstance.appUserID else null

    fun proEntitlement(environment: AppEnvironment): String =
        if (environment.variant == AppEnvironment.Variant.PRODUCTION) "Shelvr Pro" else "shelvr_pro"

    fun activePro(info: CustomerInfo, environment: AppEnvironment) = info.entitlements.active[proEntitlement(environment)]
}

class PaywallOffer(
    val offering: Offering,
    val variables: Map<String, String>,
    val trialEligible: PaywallAttempt.TrialEligibility?,
) {
    companion object {
        private const val ALTERNATE = "weekly_annual_draft"

        suspend fun load(context: Context, locale: Locale = Locale.getDefault()): PaywallOffer? {
            val offerings = Purchases.sharedInstance.awaitOfferings()
            val current = offerings.current ?: return null
            val products = current.availablePackages.map { it.product }
            val alternate = offerings.all[ALTERNATE]?.takeIf { it.identifier != current.identifier }
            var trialEligible: PaywallAttempt.TrialEligibility? = null
            val eligibility = PaywallEligibility.check(products.map { it.id }, alternate != null) { ids ->
                val statuses = ids.associateWith { id ->
                    if (products.firstOrNull { it.id == id }?.subscriptionOptions?.freeTrial != null) {
                        PaywallEligibility.Status.ELIGIBLE
                    } else {
                        PaywallEligibility.Status.UNKNOWN
                    }
                }
                trialEligible = PaywallAttempt.TrialEligibility.folding(
                    ids.map {
                        if (statuses[it] == PaywallEligibility.Status.ELIGIBLE) {
                            PaywallAttempt.TrialEligibility.ELIGIBLE
                        } else {
                            PaywallAttempt.TrialEligibility.UNKNOWN
                        }
                    },
                )
                statuses
            }
            if (eligibility.useAlternate && alternate != null) return PaywallOffer(alternate, emptyMap(), trialEligible)
            val zone = ZoneId.systemDefault()
            val day = DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "MMMd"), locale).withZone(zone)
            val variables = PaywallVariables.build(
                products.map { it.paywallProduct() },
                eligibility.eligible,
                Instant.now(),
                zone,
                formatDay = day::format,
            ) { annual ->
                val currency = annual.currencyCode ?: return@build null
                val zero = NumberFormat.getCurrencyInstance(locale).apply { this.currency = Currency.getInstance(currency) }.format(0)
                context.copy(R.string.paywall_trialOffer, "zero" to zero, "price" to annual.formattedPrice)
            }
            return PaywallOffer(current, variables, trialEligible)
        }

        private fun StoreProduct.paywallProduct() = PaywallProduct(
            id = id,
            freeTrial = subscriptionOptions?.freeTrial?.freePhase?.billingPeriod?.trialPeriod(),
            period = period?.trialPeriod(),
            currencyCode = price.currencyCode,
            formattedPrice = price.formatted,
        )

        private fun Period.trialPeriod(): TrialPeriod? = when (unit) {
            Period.Unit.DAY -> TrialUnit.DAY
            Period.Unit.WEEK -> TrialUnit.WEEK
            Period.Unit.MONTH -> TrialUnit.MONTH
            Period.Unit.YEAR -> TrialUnit.YEAR
            Period.Unit.UNKNOWN -> null
        }?.let { TrialPeriod(it, value) }
    }
}

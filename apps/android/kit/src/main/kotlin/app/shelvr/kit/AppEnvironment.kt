package app.shelvr.kit

import java.net.URI

class AppEnvironment(val variant: Variant, val convexUrl: URI) {
    enum class Variant { DEVELOPMENT, PRODUCTION }

    sealed class ConfigError(message: String) : IllegalStateException(message) {
        data object MissingConvexUrl : ConfigError("No Convex URL is configured")
        data class UnknownVariant(val variant: String) : ConfigError("Unknown build variant $variant")
        data object DevelopmentUsesProduction : ConfigError("A Debug build must not use the production deployment")
        data class ProductionUsesOtherDeployment(val url: String) :
            ConfigError("A Release build must use the production deployment, not $url")
    }

    init {
        val isProduction = convexUrl.host?.lowercase() == PRODUCTION_CONVEX_URL.host
        val isSecure = convexUrl.scheme.equals("https", ignoreCase = true) && convexUrl.port in listOf(-1, 443)
        when (variant) {
            Variant.DEVELOPMENT -> if (isProduction) throw ConfigError.DevelopmentUsesProduction
            Variant.PRODUCTION -> if (!isProduction || !isSecure) throw ConfigError.ProductionUsesOtherDeployment(convexUrl.toString())
        }
    }

    val urlScheme: String get() = if (variant == Variant.PRODUCTION) "shelvr" else "shelvr-preview"

    val oauthRedirect: String get() = "$urlScheme://auth/callback"

    val allowsAnonymousSignIn: Boolean get() = variant == Variant.DEVELOPMENT

    companion object {
        val PRODUCTION_CONVEX_URL: URI = URI("https://amiable-setter-120.convex.cloud")

        fun fromBuild(variant: String, convexUrl: String?): AppEnvironment {
            val url = convexUrl?.takeIf { it.isNotBlank() }?.let { runCatching { URI(it) }.getOrNull() }
            if (url?.host == null) throw ConfigError.MissingConvexUrl
            val parsed = when (variant) {
                "production" -> Variant.PRODUCTION
                "development" -> Variant.DEVELOPMENT
                else -> throw ConfigError.UnknownVariant(variant)
            }
            return AppEnvironment(parsed, url)
        }
    }
}

package app.shelvr.kit

import java.net.URI
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AppEnvironmentTest {
    private val dev = "https://amicable-antelope-639.convex.cloud"
    private val prod = "https://amiable-setter-120.convex.cloud"

    @Test
    fun debugUsesTheDevelopmentDeploymentAndPreviewScheme() {
        val environment = AppEnvironment.fromBuild("development", dev)
        assertEquals(AppEnvironment.Variant.DEVELOPMENT, environment.variant)
        assertEquals("shelvr-preview://auth/callback", environment.oauthRedirect)
        assertTrue(environment.allowsAnonymousSignIn)
    }

    @Test
    fun releaseUsesProductionAndTheShelvrScheme() {
        val environment = AppEnvironment.fromBuild("production", prod)
        assertEquals("shelvr://auth/callback", environment.oauthRedirect)
        assertFalse(environment.allowsAnonymousSignIn)
    }

    @Test
    fun debugRefusesProduction() {
        assertThrows(AppEnvironment.ConfigError.DevelopmentUsesProduction::class.java) {
            AppEnvironment.fromBuild("development", prod)
        }
        assertThrows(AppEnvironment.ConfigError.DevelopmentUsesProduction::class.java) {
            AppEnvironment(AppEnvironment.Variant.DEVELOPMENT, URI("https://AMIABLE-SETTER-120.convex.cloud"))
        }
    }

    @Test
    fun releaseRefusesAnyOtherDeployment() {
        for (url in listOf(dev, "https://amiable-setter-120.convex.site", "https://example.com")) {
            assertThrows(AppEnvironment.ConfigError.ProductionUsesOtherDeployment::class.java) {
                AppEnvironment.fromBuild("production", url)
            }
        }
    }

    @Test
    fun releaseRefusesProductionOverPlainHttpOrAnotherPort() {
        for (url in listOf("http://amiable-setter-120.convex.cloud", "https://amiable-setter-120.convex.cloud:8443")) {
            assertThrows(AppEnvironment.ConfigError.ProductionUsesOtherDeployment::class.java) {
                AppEnvironment.fromBuild("production", url)
            }
        }
        AppEnvironment.fromBuild("production", "https://amiable-setter-120.convex.cloud:443")
    }

    @Test
    fun anUnknownVariantIsRefused() {
        for (variant in listOf("", "Production", "release")) {
            assertThrows(AppEnvironment.ConfigError.UnknownVariant::class.java) {
                AppEnvironment.fromBuild(variant, dev)
            }
        }
    }

    @Test
    fun aMissingUrlIsRefused() {
        for (url in listOf(null, "", "not a url")) {
            assertThrows(AppEnvironment.ConfigError.MissingConvexUrl::class.java) {
                AppEnvironment.fromBuild("development", url)
            }
        }
    }
}

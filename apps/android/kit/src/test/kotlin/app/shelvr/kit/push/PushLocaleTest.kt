package app.shelvr.kit.push

import org.junit.Assert.assertEquals
import org.junit.Test

class PushLocaleTest {
    @Test
    fun aRegionalTagFallsBackToItsLanguageCatalog() {
        assertEquals("fr", PushLocale.resolve(listOf("fr-FR")))
        assertEquals("de", PushLocale.resolve(listOf("de-DE")))
        assertEquals("ja", PushLocale.resolve(listOf("ja-JP")))
        assertEquals("ko", PushLocale.resolve(listOf("ko-KR")))
        assertEquals("es", PushLocale.resolve(listOf("es-AR")))
    }

    @Test
    fun aSupportedRegionalCatalogIsKept() {
        assertEquals("fr-CA", PushLocale.resolve(listOf("fr-CA")))
        assertEquals("es-MX", PushLocale.resolve(listOf("es-MX")))
        assertEquals("pt-BR", PushLocale.resolve(listOf("pt-BR")))
        assertEquals("pt-BR", PushLocale.resolve(listOf("pt-PT")))
    }

    @Test
    fun extensionsAndUnderscoresAreIgnored() {
        assertEquals("de", PushLocale.resolve(listOf("de-DE-u-nu-latn")))
        assertEquals("fr-CA", PushLocale.resolve(listOf("fr_CA")))
    }

    @Test
    fun theFirstSupportedPreferenceWinsAndEnglishIsTheFallback() {
        assertEquals("ko", PushLocale.resolve(listOf("nl-NL", "ko-KR", "fr-FR")))
        assertEquals("en", PushLocale.resolve(listOf("nl-NL", "sv-SE")))
        assertEquals("en", PushLocale.resolve(emptyList()))
    }
}

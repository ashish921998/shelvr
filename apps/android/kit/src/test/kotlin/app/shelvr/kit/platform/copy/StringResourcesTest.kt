package app.shelvr.kit.platform.copy

import app.shelvr.kit.platform.copy.StringResources.Message
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

class StringResourcesTest {
    private val locales = File(System.getProperty("shelvr.locales"))
    private val resources = File(System.getProperty("shelvr.appResources"))

    @Test
    fun keysBecomeResourceNamesAndLocalesBecomeQualifiers() {
        assertEquals("tripShare_manage", StringResources.resourceName("tripShare.manage"))
        assertEquals("a_b_c2", StringResources.resourceName("a.b.c2"))
        assertThrows(IllegalArgumentException::class.java) { StringResources.resourceName("no_dot") }
        assertThrows(IllegalArgumentException::class.java) { StringResources.resourceName("bad.key-name") }
        assertEquals(
            listOf("values", "values-de", "values-es", "values-es-rMX", "values-fr", "values-fr-rCA", "values-ja", "values-ko", "values-pt-rBR"),
            listOf("en", "de", "es", "es-MX", "fr", "fr-CA", "ja", "ko", "pt-BR").map(StringResources::directory),
        )
    }

    @Test
    fun escapesWhatAapt2WouldOtherwiseReadAsMarkup() {
        assertEquals("Don\\'t \\\"quote\\\" a\\\\b", StringResources.escape("Don't \"quote\" a\\b"))
        assertEquals("one\\ntwo", StringResources.escape("one\ntwo"))
        assertEquals("\\@home", StringResources.escape("@home"))
        assertEquals("\\?why", StringResources.escape("?why"))
        assertEquals("a &lt;b&gt; &amp; c", StringResources.escape("a <b> & c"))
        assertEquals("\" padded \"", StringResources.escape(" padded "))
        assertEquals("\"two  spaces\"", StringResources.escape("two  spaces"))
        assertEquals("%{name} 100%", StringResources.escape("%{name} 100%"))
    }

    @Test
    fun rendersPluralsWithTheirFormsAndSkipsKeysTheLocaleLacks() {
        val english = StringResources.parse("""{"a.text": "Hi", "a.count": {"one": "%{formattedCount} save", "other": "%{formattedCount} saves"}, "a.only": "x"}""")
        val french = StringResources.parse("""{"a.text": "Salut", "a.count": {"one": "%{formattedCount} contenu", "many": "%{formattedCount} de contenus", "other": "%{formattedCount} contenus"}}""")
        val xml = StringResources.render("fr", french, english)
        assertTrue(xml.contains("<string name=\"copy_locale\">fr</string>"))
        assertTrue(xml.contains("<string name=\"a_text\" formatted=\"false\">Salut</string>"))
        assertTrue(xml.contains("<item quantity=\"one\">%{formattedCount} contenu</item>\n        <item quantity=\"many\">"))
        assertFalse(xml.contains("a_only"))
    }

    @Test
    fun refusesACatalogWhoseShapeDiffersFromEnglish() {
        val english = StringResources.parse("""{"a.text": "Hi"}""")
        val plural = StringResources.parse("""{"a.text": {"one": "x", "other": "y"}}""")
        assertThrows(IllegalArgumentException::class.java) { StringResources.render("de", plural, english) }
        assertThrows(IllegalArgumentException::class.java) { StringResources.parse("""{"a.count": {"single": "x"}}""") }
        val noOther = StringResources.parse("""{"a.text": {"one": "x"}}""")
        assertThrows(IllegalArgumentException::class.java) { StringResources.render("de", noOther, noOther) }
    }

    @Test
    fun theCommittedResourcesMatchTheCatalogs() {
        for ((path, xml) in StringResources.generate(locales)) {
            val file = File(resources, path)
            assertTrue("$path is missing: run pnpm localization:generate", file.exists())
            assertEquals("$path is stale: run pnpm localization:generate, which must render as StringResources.render does", xml, file.readText())
        }
    }

    @Test
    fun everyMessageReadsBackAsTheCatalogText() {
        for (locale in StringResources.catalogLocales(locales)) {
            val catalog = StringResources.parse(File(locales, "$locale.json").readText())
            val read = readBack(File(resources, "${StringResources.directory(locale)}/${StringResources.FILE_NAME}"))
            assertEquals(locale, read.getValue(StringResources.LOCALE_NAME))
            for ((key, message) in catalog) {
                val name = StringResources.resourceName(key)
                when (message) {
                    is Message.Text -> assertEquals("$locale $key", message.value, read[name])
                    is Message.Plural -> for ((form, text) in message.forms) assertEquals("$locale $key $form", text, read["$name#$form"])
                }
            }
        }
    }

    @Test
    fun navigationPlanningAndProLabelsResolveToTheSelectedLanguage() {
        val labels = mapOf(
            "action_add" to "common.add",
            "action_go_out" to "plan.goOut",
            "plan_go_out" to "plan.goOut",
            "go_out_question" to "goOut.question",
            "trip_start_date" to "tripSetup.startDate",
            "item_needs_pro" to "item.needsPro",
        )
        val defaults = listOf("strings", "city_strings", "library_strings")
            .flatMap { readBack(File(resources, "values/$it.xml")).entries }.associate { it.toPair() }
        for (locale in StringResources.catalogLocales(locales)) {
            val catalog = StringResources.parse(File(locales, "$locale.json").readText())
            val translated = readBack(File(resources, "${StringResources.directory(locale)}/${StringResources.FILE_NAME}"))
            for ((name, key) in labels) {
                val target = defaults.getValue(name).removePrefix("@string/")
                assertEquals("$locale $name", (catalog.getValue(key) as Message.Text).value, translated[target])
            }
        }
    }

    @Test
    fun noGeneratedNameCollidesWithAHandWrittenString() {
        val generated = readBack(File(resources, "values/${StringResources.FILE_NAME}")).keys.map { it.substringBefore('#') }.toSet()
        val handWritten = resources.listFiles()!!.filter { it.name.startsWith("values") }
            .flatMap { dir -> dir.listFiles()!!.filter { it.extension == "xml" && it.name != StringResources.FILE_NAME } }
            .flatMap { readBack(it).keys }
        assertEquals(emptyList<String>(), handWritten.filter { it in generated })
    }

    @Test
    fun frenchAndGermanMatchTheirSnapshots() {
        for (locale in listOf("fr", "de")) {
            val snapshot = javaClass.classLoader.getResource("locale-snapshots/$locale.txt")!!.readText()
            val read = readBack(File(resources, "${StringResources.directory(locale)}/${StringResources.FILE_NAME}"))
            val rendered = snapshot.lines().filter(String::isNotBlank).joinToString("\n", postfix = "\n") { line ->
                val name = line.substringBefore(" = ")
                "$name = ${read[name]}"
            }
            assertEquals(locale, snapshot, rendered)
        }
    }

    private fun readBack(file: File): Map<String, String> {
        val document = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file)
        val values = mutableMapOf<String, String>()
        val strings = document.getElementsByTagName("string")
        for (i in 0 until strings.length) {
            val element = strings.item(i) as Element
            values[element.getAttribute("name")] = unescape(element.textContent)
        }
        val plurals = document.getElementsByTagName("plurals")
        for (i in 0 until plurals.length) {
            val element = plurals.item(i) as Element
            val items = element.getElementsByTagName("item")
            for (j in 0 until items.length) {
                val item = items.item(j) as Element
                values["${element.getAttribute("name")}#${item.getAttribute("quantity")}"] = unescape(item.textContent)
            }
        }
        return values
    }

    private fun unescape(raw: String): String {
        val quoted = raw.length >= 2 && raw.startsWith("\"") && raw.endsWith("\"") && !raw.endsWith("\\\"")
        val body = if (quoted) raw.substring(1, raw.length - 1) else raw.trim().replace(Regex("[ \t\n]+"), " ")
        val out = StringBuilder()
        var i = 0
        while (i < body.length) {
            val char = body[i]
            if (char == '\\' && i + 1 < body.length) {
                out.append(
                    when (val next = body[i + 1]) {
                        'n' -> '\n'
                        't' -> '\t'
                        else -> next
                    },
                )
                i += 2
            } else {
                out.append(char)
                i += 1
            }
        }
        return out.toString()
    }
}

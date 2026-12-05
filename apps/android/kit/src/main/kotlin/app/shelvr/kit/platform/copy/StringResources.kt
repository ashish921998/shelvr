package app.shelvr.kit.platform.copy

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

object StringResources {
    val supportedLocales = listOf("en", "de", "es", "es-MX", "fr", "fr-CA", "ja", "ko", "pt-BR")

    const val FILE_NAME = "copy.xml"
    const val LOCALE_NAME = "copy_locale"
    private val QUANTITIES = listOf("zero", "one", "two", "few", "many", "other")
    private val KEY = Regex("[A-Za-z][A-Za-z0-9]*(\\.[A-Za-z0-9]+)+")

    sealed interface Message {
        data class Text(val value: String) : Message

        data class Plural(val forms: Map<String, String>) : Message
    }

    fun resourceName(key: String): String {
        require(KEY.matches(key)) { "Catalog key $key cannot become a resource name" }
        return key.replace('.', '_')
    }

    fun directory(locale: String): String {
        if (locale == "en") return "values"
        val parts = locale.split("-")
        return if (parts.size == 1) "values-${parts[0]}" else "values-${parts[0]}-r${parts[1]}"
    }

    fun parse(json: String): Map<String, Message> =
        Json.parseToJsonElement(json).jsonObject.mapValues { (key, value) ->
            when {
                value is JsonPrimitive && value.isString -> Message.Text(value.content)
                value is JsonObject -> Message.Plural(
                    value.mapValues { (form, text) ->
                        require(form in QUANTITIES) { "$key has an unknown plural form $form" }
                        require(text is JsonPrimitive && text.isString) { "$key.$form is not text" }
                        text.content
                    },
                )
                else -> throw IllegalArgumentException("$key is neither text nor plural forms")
            }
        }

    fun render(locale: String, catalog: Map<String, Message>, english: Map<String, Message>): String {
        val out = StringBuilder()
        out.append("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n")
        out.append("<!-- Generated from apps/native/src/locales/$locale.json by ./gradlew :kit:generateStringResources. Do not edit. -->\n")
        out.append("<resources xmlns:tools=\"http://schemas.android.com/tools\">\n")
        out.append("    <string name=\"$LOCALE_NAME\">$locale</string>\n")
        for ((key, source) in english) {
            val message = catalog[key] ?: continue
            val name = resourceName(key)
            when (message) {
                is Message.Text -> {
                    require(source is Message.Text) { "$key is text in $locale but plural in English" }
                    out.append("    <string name=\"$name\" formatted=\"false\">${escape(message.value)}</string>\n")
                }
                is Message.Plural -> {
                    require(source is Message.Plural) { "$key is plural in $locale but text in English" }
                    require("other" in message.forms) { "$key in $locale has no other form" }
                    out.append("    <plurals name=\"$name\" tools:ignore=\"ImpliedQuantity,UnusedQuantity\">\n")
                    for (quantity in QUANTITIES) {
                        val text = message.forms[quantity] ?: continue
                        out.append("        <item quantity=\"$quantity\">${escape(text)}</item>\n")
                    }
                    out.append("    </plurals>\n")
                }
            }
        }
        out.append("</resources>\n")
        return out.toString()
    }

    fun escape(text: String): String {
        val out = StringBuilder()
        if (text.startsWith("@") || text.startsWith("?")) out.append('\\')
        for (char in text) {
            when (char) {
                '\\' -> out.append("\\\\")
                '\'' -> out.append("\\'")
                '"' -> out.append("\\\"")
                '\n' -> out.append("\\n")
                '\t' -> out.append("\\t")
                '&' -> out.append("&amp;")
                '<' -> out.append("&lt;")
                '>' -> out.append("&gt;")
                else -> out.append(char)
            }
        }
        val escaped = out.toString()
        return if (escaped != escaped.trim() || "  " in escaped) "\"$escaped\"" else escaped
    }

    fun generate(locales: File): Map<String, String> {
        val catalogs = supportedLocales.associateWith { parse(File(locales, "$it.json").readText()) }
        val english = catalogs.getValue("en")
        return catalogs.entries.associate { (locale, catalog) ->
            "${directory(locale)}/$FILE_NAME" to render(locale, catalog, english)
        }
    }

    @JvmStatic
    fun main(args: Array<String>) {
        require(args.size == 2) { "usage: StringResources <locales dir> <res dir>" }
        val res = File(args[1])
        for ((path, xml) in generate(File(args[0]))) {
            val file = File(res, path)
            file.parentFile.mkdirs()
            file.writeText(xml)
        }
    }
}

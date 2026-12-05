package app.shelvr.kit.city

import kotlinx.serialization.json.Json

internal val json = Json { ignoreUnknownKeys = true }

internal inline fun <reified T> fixture(name: String): T =
    json.decodeFromString(checkNotNull(object {}.javaClass.classLoader.getResource(name)) { name }.readText())

internal inline fun <reified T> decode(text: String): T = json.decodeFromString(text)

package app.shelvr.kit.library

import app.shelvr.kit.passport.PassportSection
import java.text.Normalizer
import java.util.Locale

object LibraryBrowse {
    private val MARKS = Regex("\\p{Mn}+")
    private val WHITESPACE = Regex("[\\s\\p{Z}]+")
    private val LETTERS = mapOf(
        'æ' to "ae", 'œ' to "oe", 'ø' to "o", 'ł' to "l", 'đ' to "d", 'ð' to "d",
        'þ' to "th", 'ß' to "ss", 'ı' to "i", 'ħ' to "h", 'ς' to "σ",
    )

    fun ranked(saves: List<LibrarySave>, query: String): List<LibrarySave> {
        val key = searchKey(query)
        if (key.isEmpty()) return saves
        return saves.sortedBy { save ->
            val title = searchKey(save.title.orEmpty())
            when {
                title == key -> 0
                title.startsWith(key) -> 1
                else -> 2
            }
        }
    }

    fun inCity(saves: List<LibrarySave>, city: String?): List<LibrarySave> =
        if (city == null) saves else saves.filter { it.inCity(city) }

    fun cityChips(source: List<LibrarySave>, selected: String?): List<String> {
        val chosen = selected?.let { PassportSection.cityKey(it) }
        val found = source.flatMap { it.cities.orEmpty() }.map { name ->
            if (selected != null && PassportSection.cityKey(name) == chosen) selected else name
        }
        return (found + listOfNotNull(selected)).distinctBy { PassportSection.cityKey(it) }
    }

    fun browsed(recents: List<LibrarySave>, city: String?, loaded: Pair<String, List<LibrarySave>>?): List<LibrarySave> =
        loaded?.takeIf { city != null && it.first == city }?.second ?: inCity(recents.filterNot { it.needsReview }, city)

    private fun LibrarySave.inCity(city: String): Boolean {
        val key = PassportSection.cityKey(city)
        return cities.orEmpty().any { PassportSection.cityKey(it) == key }
    }

    private fun searchKey(text: String): String =
        Normalizer.normalize(text, Normalizer.Form.NFD).replace(MARKS, "").uppercase(Locale.ROOT).lowercase(Locale.ROOT)
            .fold(StringBuilder()) { key, letter -> key.append(LETTERS[letter] ?: letter) }.toString()
            .split(WHITESPACE).filter { it.isNotEmpty() }.joinToString(" ")
}

package app.shelvr.kit.map

import java.text.Normalizer
import java.util.Locale

internal object Text {
    private val apostrophes = setOf('\'', '’', 'ʼ')

    fun words(name: String): List<String> {
        val normalized = unmarked(Normalizer.normalize(name, Normalizer.Form.NFKD))
            .lowercase(Locale.ROOT)
            .filterNot { it in apostrophes }
        return splitCodePoints(normalized) { !letterOrNumber(it) }
    }

    fun key(name: String): String {
        val trimmed = splitCodePoints(name, ::isSpace).joinToString(" ")
        val clipped = if (trimmed.length > 80) trimmed.substring(0, 79) else trimmed
        val lowered = unmarked(Normalizer.normalize(clipped, Normalizer.Form.NFKD)).lowercase(Locale.ROOT)
        return buildString { lowered.codePoints().filter(::letterOrNumber).forEach(::appendCodePoint) }
    }

    fun folded(text: String): String =
        unmarked(Normalizer.normalize(text, Normalizer.Form.NFD)).lowercase(Locale.ROOT)

    fun whitespaceWords(text: String): List<String> = splitCodePoints(text, ::isSpace)

    private fun isSpace(codePoint: Int): Boolean = Character.isWhitespace(codePoint) || Character.isSpaceChar(codePoint)

    private fun unmarked(text: String): String = buildString {
        text.codePoints().filter { !isMark(it) }.forEach(::appendCodePoint)
    }

    private fun isMark(codePoint: Int): Boolean = when (Character.getType(codePoint).toByte()) {
        Character.NON_SPACING_MARK, Character.COMBINING_SPACING_MARK, Character.ENCLOSING_MARK -> true
        else -> false
    }

    private fun letterOrNumber(codePoint: Int): Boolean = when (Character.getType(codePoint).toByte()) {
        Character.UPPERCASE_LETTER, Character.LOWERCASE_LETTER, Character.TITLECASE_LETTER,
        Character.MODIFIER_LETTER, Character.OTHER_LETTER, Character.DECIMAL_DIGIT_NUMBER,
        Character.LETTER_NUMBER, Character.OTHER_NUMBER,
        -> true
        else -> false
    }

    private fun splitCodePoints(text: String, separator: (Int) -> Boolean): List<String> {
        val parts = mutableListOf<String>()
        val current = StringBuilder()
        text.codePoints().forEach { point ->
            if (separator(point)) {
                if (current.isNotEmpty()) parts += current.toString()
                current.setLength(0)
            } else {
                current.appendCodePoint(point)
            }
        }
        if (current.isNotEmpty()) parts += current.toString()
        return parts
    }
}

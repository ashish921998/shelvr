package app.shelvr.save.social

internal fun mostlyShown(offset: Int, size: Int, end: Int): Boolean {
    val visible = minOf(offset + size, end) - maxOf(offset, 0)
    return if (size <= end) visible >= size else visible * 2 >= end
}

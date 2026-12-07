package app.shelvr.save.social

internal fun headlineShown(offset: Int, size: Int, headline: Int, end: Int): Boolean =
    offset >= 0 && offset + minOf(size, headline) <= end

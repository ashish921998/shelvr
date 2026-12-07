package app.shelvr.save.social

import androidx.compose.ui.geometry.Rect

internal fun headlineInside(headline: Rect, list: Rect): Boolean =
    !headline.isEmpty && !list.isEmpty && headline.top >= list.top && headline.bottom <= list.bottom

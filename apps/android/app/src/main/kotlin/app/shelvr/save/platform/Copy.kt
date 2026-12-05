package app.shelvr.save.platform

import android.content.Context
import androidx.annotation.PluralsRes
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import app.shelvr.kit.platform.copy.CopyTemplate
import app.shelvr.save.R
import java.text.NumberFormat
import java.util.Locale

@Composable
fun copy(@StringRes id: Int, vararg values: Pair<String, String>): String =
    CopyTemplate.fill(stringResource(id), values.toMap(), stringResource(R.string.copy_locale))

@Composable
fun copy(@PluralsRes id: Int, count: Int, vararg values: Pair<String, String>): String {
    val locale = LocalConfiguration.current.locales[0]
    return CopyTemplate.fill(
        pluralStringResource(id, count),
        countValues(count, locale) + values,
        stringResource(R.string.copy_locale),
    )
}

fun Context.copy(@StringRes id: Int, vararg values: Pair<String, String>): String =
    CopyTemplate.fill(getString(id), values.toMap(), getString(R.string.copy_locale))

fun Context.copy(@PluralsRes id: Int, count: Int, vararg values: Pair<String, String>): String {
    val locale = resources.configuration.locales[0] ?: Locale.getDefault()
    return CopyTemplate.fill(
        resources.getQuantityString(id, count),
        countValues(count, locale) + values,
        getString(R.string.copy_locale),
    )
}

private fun countValues(count: Int, locale: Locale): Map<String, String> =
    mapOf("count" to count.toString(), "formattedCount" to NumberFormat.getIntegerInstance(locale).format(count))

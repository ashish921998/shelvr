package app.shelvr.save

import android.content.Context
import android.os.Build
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.core.view.WindowCompat
import app.shelvr.kit.account.Appearance
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext

private val Light = lightColorScheme(
    primary = Color(0xFF935D09),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFF7E8CD),
    onPrimaryContainer = Color(0xFF2B2418),
    background = Color(0xFFFAF6EE),
    onBackground = Color(0xFF2B2418),
    surface = Color(0xFFFAF6EE),
    onSurface = Color(0xFF2B2418),
    surfaceContainerLowest = Color(0xFFFFFDF8),
    surfaceContainerLow = Color(0xFFF6F1E7),
    surfaceContainer = Color(0xFFF1EBDF),
    surfaceContainerHigh = Color(0xFFEFE9DC),
    surfaceContainerHighest = Color(0xFFE6DECE),
    surfaceVariant = Color(0xFFECE3D1),
    onSurfaceVariant = Color(0xFF6F6553),
    secondary = Color(0xFF6F6553),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFF7E8CD),
    onSecondaryContainer = Color(0xFF2B2418),
    outline = Color(0xFF857A68),
    outlineVariant = Color(0xFFD9CFBE),
)

private val Dark = darkColorScheme(
    primary = Color(0xFFF0C078),
    onPrimary = Color(0xFF2B2418),
    primaryContainer = Color(0xFF3A2F1C),
    onPrimaryContainer = Color(0xFFF4EDDD),
    background = Color(0xFF191510),
    onBackground = Color(0xFFF4EDDD),
    surface = Color(0xFF191510),
    onSurface = Color(0xFFF4EDDD),
    surfaceContainerLowest = Color(0xFF14110D),
    surfaceContainerLow = Color(0xFF1F1A14),
    surfaceContainer = Color(0xFF241F18),
    surfaceContainerHigh = Color(0xFF2E2A24),
    surfaceContainerHighest = Color(0xFF38332B),
    surfaceVariant = Color(0xFF3D382F),
    onSurfaceVariant = Color(0xFFB8AD99),
    secondary = Color(0xFFB8AD99),
    onSecondary = Color(0xFF2B2418),
    secondaryContainer = Color(0xFF3A2F1C),
    onSecondaryContainer = Color(0xFFF4EDDD),
    outline = Color(0xFF8F8573),
    outlineVariant = Color(0xFF3F372B),
)

object AppearanceSetting {
    private const val PREFERENCES = "shelvr-appearance"
    private const val KEY = "appearance"
    private val current = MutableStateFlow(Appearance.SYSTEM)

    val value: StateFlow<Appearance> = current.asStateFlow()

    suspend fun load(context: Context) {
        current.value = withContext(Dispatchers.IO) { Appearance.stored(preferences(context).getString(KEY, null)) }
    }

    suspend fun set(context: Context, appearance: Appearance) {
        current.value = appearance
        withContext(NonCancellable + Dispatchers.IO) { preferences(context).edit().putString(KEY, appearance.key).commit() }
    }

    private fun preferences(context: Context) = context.applicationContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
}

@Composable
fun darkTheme(): Boolean {
    val appearance by AppearanceSetting.value.collectAsState()
    return appearance.dark(isSystemInDarkTheme())
}

@Composable
fun ShelvrTheme(content: @Composable () -> Unit) {
    val dark = darkTheme()
    val window = LocalActivity.current?.window
    SideEffect {
        window?.let {
            WindowCompat.getInsetsController(it, it.decorView).apply {
                isAppearanceLightStatusBars = !dark
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) isAppearanceLightNavigationBars = !dark
            }
        }
    }
    MaterialTheme(colorScheme = if (dark) Dark else Light, content = content)
}

val ColorScheme.progressTrack: Color
    get() = if (background.luminance() < 0.5f) Color(0xFF75633F) else Color(0xFFD6C3A3)

private val chipCheckIcon: @Composable () -> Unit = {
    Icon(Icons.Filled.Check, contentDescription = null, modifier = Modifier.size(FilterChipDefaults.IconSize))
}

fun chipCheck(selected: Boolean): (@Composable () -> Unit)? = if (selected) chipCheckIcon else null

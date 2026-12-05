package app.shelvr.save

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val Light = lightColorScheme(
    primary = Color(0xFF935D09),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFF7E8CD),
    onPrimaryContainer = Color(0xFF2B2418),
    background = Color(0xFFFAF6EE),
    onBackground = Color(0xFF2B2418),
    surface = Color(0xFFFAF6EE),
    onSurface = Color(0xFF2B2418),
    surfaceContainer = Color(0xFFF1EBDF),
    onSurfaceVariant = Color(0xFF6F6553),
    outline = Color(0xFFD9CFBE),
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
    surfaceContainer = Color(0xFF241F18),
    onSurfaceVariant = Color(0xFFB8AD99),
    outline = Color(0xFF3F372B),
)

@Composable
fun ShelvrTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) Dark else Light, content = content)
}

package app.shelvr.save.library

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.shelvr.kit.library.LibrarySave
import app.shelvr.save.R
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.request.crossfade
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

@Composable
fun SaveRow(save: LibrarySave, modifier: Modifier = Modifier, featured: Boolean = false, places: Boolean = false) {
    val size = if (featured) 62.dp else 48.dp
    val corner = if (featured) 12.dp else 8.dp
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        val cover = save.cover
        if (cover != null) {
            RemoteImage(cover, Modifier.size(size).clip(RoundedCornerShape(corner)))
        } else if (featured) {
            Box(
                Modifier.size(size).clip(RoundedCornerShape(corner)).background(MaterialTheme.colorScheme.background),
                contentAlignment = Alignment.Center,
            ) {
                Icon(ShelvrIcons.Bookmark, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(if (featured) 4.dp else 2.dp)) {
            Text(
                save.name(stringResource(R.string.homePlaces_untitled)),
                style = if (featured) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyLarge,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Text(subtitle(save), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            val names = save.placeNames()
            if (places && names.isNotEmpty()) {
                Text(
                    names.joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun subtitle(save: LibrarySave): String {
    if (save.isProcessing) return stringResource(R.string.homePlaces_noPlaceReading)
    val city = save.cities?.firstOrNull()
    if (city != null && save.status == "ready") return city
    return stringResource(if (save.status == "failed" || save.enrichment == "partial") R.string.homePlaces_reviewFailed else R.string.homePlaces_noPlaceNone)
}

@Composable
fun RemoteImage(url: String, modifier: Modifier, contentScale: ContentScale = ContentScale.Crop, description: String? = null) {
    AsyncImage(
        model = ImageRequest.Builder(LocalContext.current).data(url).crossfade(true).build(),
        contentDescription = description,
        contentScale = contentScale,
        modifier = modifier.background(MaterialTheme.colorScheme.surfaceContainer),
    )
}

@Composable
fun FeaturedCard(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(0.5.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(16.dp)),
    ) { content() }
}

@Composable
fun dayTitle(day: LocalDate, today: LocalDate = LocalDate.now()): String = when (day) {
    today -> stringResource(R.string.homePlaces_today)
    today.minusDays(1) -> stringResource(R.string.homePlaces_yesterday)
    else -> day.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM))
}

@Composable
fun skeletonAlpha(): Float {
    val transition = rememberInfiniteTransition(label = "skeleton")
    val alpha by transition.animateFloat(0.45f, 0.9f, infiniteRepeatable(tween(800), RepeatMode.Reverse), label = "alpha")
    return alpha
}

@Composable
fun SkeletonBlock(width: Dp?, height: Dp, alpha: Float, corner: Dp = 6.dp) {
    val base = if (width != null) Modifier.width(width) else Modifier.fillMaxWidth()
    Box(base.height(height).alpha(alpha).clip(RoundedCornerShape(corner)).background(MaterialTheme.colorScheme.outlineVariant))
}

@Composable
fun SkeletonSaveRow(featured: Boolean, alpha: Float, announce: Boolean) {
    val label = stringResource(R.string.common_loading)
    val semantics = if (announce) Modifier.semantics { contentDescription = label } else Modifier.clearAndSetSemantics { }
    val row = @Composable {
        Row(Modifier.padding(if (featured) 10.dp else 0.dp), verticalAlignment = Alignment.CenterVertically) {
            SkeletonBlock(if (featured) 62.dp else 48.dp, if (featured) 62.dp else 48.dp, alpha, if (featured) 12.dp else 8.dp)
            Spacer(Modifier.width(12.dp))
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SkeletonBlock(180.dp, 14.dp, alpha)
                SkeletonBlock(90.dp, 10.dp, alpha)
            }
        }
    }
    if (featured) FeaturedCard(semantics) { row() } else Box(semantics.padding(horizontal = 16.dp, vertical = 10.dp)) { row() }
}

@Composable
fun Message(
    title: String,
    modifier: Modifier = Modifier,
    body: String? = null,
    icon: ImageVector? = null,
    action: String? = null,
    onAction: (() -> Unit)? = null,
) {
    Column(
        modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (icon != null) Icon(icon, null, Modifier.size(32.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        if (body != null) {
            Text(body, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
        if (action != null && onAction != null) {
            Spacer(Modifier.height(4.dp))
            Button(onClick = onAction) { Text(action) }
        }
    }
}

@Composable
fun RetryMessage(onRetry: () -> Unit, modifier: Modifier = Modifier, title: String = stringResource(R.string.errors_retrySoon)) {
    Message(title, modifier, action = stringResource(R.string.common_retry), onAction = onRetry)
}

@Composable
fun CenteredLoading(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        androidx.compose.material3.CircularProgressIndicator()
    }
}

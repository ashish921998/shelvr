package app.shelvr.save.saving

import androidx.annotation.DrawableRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import app.shelvr.save.R
import app.shelvr.save.city.PrimaryButton
import app.shelvr.save.library.FeaturedCard
import app.shelvr.save.library.ShelvrIcons

private val TileShape = RoundedCornerShape(14.dp)

private val Fan = listOf(R.drawable.source_tiktok, R.drawable.source_instagram, R.drawable.source_camera, R.drawable.source_google_maps)

@Composable
fun HowToShareScreen(open: (String) -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(top = 8.dp, bottom = 24.dp)
            .testTag("how_to_share"),
        verticalArrangement = Arrangement.spacedBy(24.dp),
    ) {
        Header()
        FeaturedCard {
            Column(Modifier.padding(vertical = 4.dp)) {
                Step(1, R.string.howToShare_share, R.string.howToShare_shareBody) {
                    Box(Modifier.size(48.dp).background(MaterialTheme.colorScheme.surfaceContainerHighest, TileShape), Alignment.Center) {
                        Icon(Icons.Filled.Share, null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.primary)
                    }
                }
                SourceDivider()
                Step(2, R.string.howToShare_pick, R.string.howToShare_pickBody) { Picture(R.drawable.shelvr_icon, 48) }
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                stringResource(R.string.howToShare_sourcesTitle),
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.semantics { heading() },
            )
            FeaturedCard {
                Column(Modifier.padding(vertical = 4.dp)) {
                    Source(R.drawable.source_tiktok, "TikTok", stringResource(R.string.howToShare_tiktokBody))
                    SourceDivider()
                    Source(R.drawable.source_instagram, "Instagram", stringResource(R.string.howToShare_instagramBody))
                    SourceDivider()
                    Source(
                        R.drawable.source_camera,
                        stringResource(R.string.howToShare_screenshot),
                        stringResource(R.string.howToShare_screenshotBody),
                    )
                    SourceDivider()
                    Source(R.drawable.source_google_maps, "Google Maps", stringResource(R.string.howToShare_mapsBody))
                }
            }
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            PrimaryButton(stringResource(R.string.howToShare_addScreenshot), { open("/photo") }, Modifier.testTag("how_to_share_photo"))
            TextButton({ open("/add") }, Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("how_to_share_paste_link")) {
                Icon(ShelvrIcons.Link, null, Modifier.size(20.dp))
                Text(stringResource(R.string.addSheet_pasteLink), Modifier.padding(start = 8.dp), style = MaterialTheme.typography.titleSmall)
            }
        }
    }
}

@Composable
private fun Header() {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.padding(start = 4.dp).clearAndSetSemantics {}, horizontalArrangement = Arrangement.spacedBy((-10).dp)) {
            Fan.forEachIndexed { index, picture ->
                Image(
                    painterResource(picture),
                    null,
                    Modifier.zIndex((Fan.size - index).toFloat()).rotate(if (index % 2 == 0) -6f else 6f).size(40.dp).clip(TileShape)
                        .border(2.dp, MaterialTheme.colorScheme.background, TileShape),
                )
            }
        }
        Text(
            stringResource(R.string.howToShare_title),
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            stringResource(R.string.howToShare_lead),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun Step(number: Int, title: Int, body: Int, glyph: @Composable () -> Unit) {
    Row(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Box(Modifier.clearAndSetSemantics {}) {
            Box(Modifier.padding(6.dp)) { glyph() }
            Box(
                Modifier.size(20.dp).background(MaterialTheme.colorScheme.primary, CircleShape)
                    .border(2.dp, MaterialTheme.colorScheme.surfaceContainer, CircleShape),
                Alignment.Center,
            ) {
                Text(
                    number.toString(),
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onPrimary,
                )
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(stringResource(title), style = MaterialTheme.typography.titleMedium)
            Text(stringResource(body), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun Source(@DrawableRes picture: Int, title: String, body: String) {
    Row(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Box(Modifier.padding(horizontal = 6.dp)) { Picture(picture, 40) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            Text(body, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun Picture(@DrawableRes picture: Int, size: Int) {
    Image(painterResource(picture), null, Modifier.size(size.dp).clip(TileShape))
}

@Composable
private fun SourceDivider() {
    HorizontalDivider(Modifier.padding(start = 76.dp), color = MaterialTheme.colorScheme.outlineVariant)
}

package app.shelvr.save.saving

import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.res.vectorResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.shelvr.save.R
import app.shelvr.save.library.FeaturedCard
import app.shelvr.save.library.ShelvrIcons

private data class Tile(val route: String, @StringRes val title: Int, val icon: ImageVector, val tag: String)

@Composable
fun AddSpotsScreen(open: (String) -> Unit) {
    val tiles = listOf(
        Tile("/add", R.string.addSheet_googleMapsList, ImageVector.vectorResource(R.drawable.ic_map), "add_spots_google_maps"),
        Tile("/photo", R.string.item_photo, ShelvrIcons.Photo, "add_spots_photo"),
        Tile("/how-to-share", R.string.addSheet_howToShare, ShelvrIcons.Slideshow, "add_spots_how_to_share"),
    )
    val columns = if (LocalDensity.current.fontScale >= 1.5f) 1 else 2
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(top = 8.dp, bottom = 24.dp)
            .testTag("add_spots_screen"),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        FeaturedCard(Modifier.clickable { open("/add") }.testTag("add_spots_paste_link")) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 72.dp).padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(ShelvrIcons.Link, null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.primary)
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.addSheet_pasteLink), style = MaterialTheme.typography.titleMedium)
                    Text(
                        stringResource(R.string.addSheet_pasteLinkHint),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            tiles.chunked(columns).forEach { row ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { tile -> TileCard(tile, Modifier.weight(1f)) { open(tile.route) } }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                stringResource(R.string.addSheet_organize),
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.semantics { heading() },
            )
            FeaturedCard(Modifier.clickable { open("/new-shared-list") }.testTag("add_spots_new_shared_list")) {
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Icon(ShelvrIcons.Group, null, Modifier.size(22.dp), tint = MaterialTheme.colorScheme.primary)
                    Text(
                        stringResource(R.string.sharedLists_newTitle),
                        style = MaterialTheme.typography.titleSmall,
                        modifier = Modifier.weight(1f),
                    )
                    Icon(
                        Icons.AutoMirrored.Filled.KeyboardArrowRight,
                        null,
                        Modifier.size(18.dp),
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

@Composable
private fun TileCard(tile: Tile, modifier: Modifier, onClick: () -> Unit) {
    FeaturedCard(modifier.clickable(onClick = onClick).testTag(tile.tag)) {
        Column(Modifier.fillMaxWidth().heightIn(min = 82.dp).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(tile.icon, null, Modifier.size(24.dp), tint = MaterialTheme.colorScheme.primary)
            Text(stringResource(tile.title), style = MaterialTheme.typography.titleSmall)
        }
    }
}

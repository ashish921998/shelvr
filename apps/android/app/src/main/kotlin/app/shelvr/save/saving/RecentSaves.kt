package app.shelvr.save.saving

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.shelvr.save.R
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.platform.copy
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class RecentSave(@SerialName("_id") val id: String, val url: String? = null, val title: String? = null, val note: String? = null)

@Serializable
data class RecentSavesPage(val page: List<RecentSave>)

@Composable
fun RecentSaves() {
    val app = LocalContext.current.applicationContext as ShelvrApplication
    val pages = remember(app) {
        app.client.subscribe<RecentSavesPage>(
            "items:listItemsPage",
            mapOf("paginationOpts" to mapOf("numItems" to RECENT_SAVES, "cursor" to null)),
        )
    }
    val result by pages.collectAsStateWithLifecycle(initialValue = null)
    val saves = result?.getOrNull()?.page ?: return
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth().padding(top = 12.dp).testTag("recent_saves"),
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
            Text(
                copy(R.string.homePlaces_rowCount, "title" to stringResource(R.string.homePlaces_recents), "n" to saves.size.toString()),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            saves.take(VISIBLE_SAVES).forEach { save ->
                Text(
                    listOf(save.url, save.title, save.note).firstOrNull { !it.isNullOrBlank() } ?: stringResource(R.string.homePlaces_untitled),
                    style = MaterialTheme.typography.bodyMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(top = 6.dp).testTag("recent_save"),
                )
            }
        }
    }
}

private const val RECENT_SAVES = 20.0
private const val VISIBLE_SAVES = 5

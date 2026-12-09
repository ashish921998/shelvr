package app.shelvr.save.library

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.shelvr.kit.library.LibrarySave
import app.shelvr.save.R
import java.time.ZoneId

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun LibraryListScreen(library: LibraryViewModel, review: Boolean, open: (LibraryRoute) -> Unit, back: () -> Unit) {
    val feed by library.feed.collectAsStateWithLifecycle()
    val scroll = TopAppBarDefaults.pinnedScrollBehavior()
    val rows = feed.rows
    val visible = remember(rows, review) { if (review) rows.filter { it.needsReview } else rows }
    val days = remember(visible) { LibrarySave.days(visible, ZoneId.systemDefault()) }
    Scaffold(
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection).testTag(if (review) "library_review_list" else "library_saves"),
        topBar = {
            TopAppBar(
                title = { Text(stringResource(if (review) R.string.homePlaces_reviewTitle else R.string.homePlaces_allSaves)) },
                navigationIcon = { BackButton(back) },
                scrollBehavior = scroll,
            )
        },
    ) { padding ->
        LazyColumn(
            Modifier.fillMaxSize().testTag("library_list"),
            state = rememberLazyListState(),
            contentPadding = PaddingValues(top = padding.calculateTopPadding(), bottom = padding.calculateBottomPadding() + 16.dp),
        ) {
            if (feed.loading) {
                items(8, key = { "skeleton-$it" }, contentType = { "skeleton" }) { index ->
                    SkeletonSaveRow(featured = false, alpha = skeletonAlpha(), announce = index == 0)
                }
            }
            if (feed.pages.isNotEmpty()) {
                if (review && visible.isEmpty() && !feed.hasMore) {
                    item(key = "done") { Message(stringResource(R.string.digest_emptyTitle), icon = Icons.Filled.CheckCircle) }
                } else if (!review && rows.isEmpty()) {
                    item(key = "empty") {
                        Message(stringResource(R.string.homePlaces_emptyTitle), body = stringResource(R.string.homePlaces_emptyBody), icon = ShelvrIcons.Bookmark)
                    }
                }
                for ((day, saves) in days) {
                    stickyHeader(key = "day-$day", contentType = "day") {
                        DayHeading(
                            dayTitle(day),
                            Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background).padding(horizontal = 16.dp, vertical = 8.dp),
                        )
                    }
                    items(saves, key = { it.id }, contentType = { "save" }) { save ->
                        SaveRow(
                            save,
                            Modifier
                                .fillMaxWidth()
                                .clickable { open(LibraryRoute.Item(save.id, from = "home")) }
                                .heightIn(min = 64.dp)
                                .padding(horizontal = 16.dp, vertical = 8.dp)
                                .testTag("save_row"),
                        )
                    }
                }
                if (feed.canLoadMore) {
                    val cursor = feed.pages.last().continueCursor
                    item(key = "more-$cursor", contentType = "more") {
                        LaunchedEffect(cursor) { library.loadMore() }
                        Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
                        }
                    }
                }
            }
            if (feed.failed) {
                item(key = "retry") { RetryMessage(library::retryFeed) }
            }
        }
    }
}

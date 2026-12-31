package app.shelvr.save.library

import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.shelvr.kit.library.LibraryBrowse
import app.shelvr.kit.library.LibraryCity
import app.shelvr.kit.library.LibraryFeed
import app.shelvr.kit.library.LibrarySave
import app.shelvr.kit.library.LibrarySearch
import app.shelvr.save.R
import app.shelvr.save.platform.copy
import java.time.ZoneId

private const val RECENTS = 8
private const val CAROUSEL_CITIES = 12

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LibraryHomeScreen(
    library: LibraryViewModel,
    open: (LibraryRoute) -> Unit,
    actions: @Composable RowScope.() -> Unit = {},
    openLink: (String) -> Unit = {},
    header: @Composable () -> Unit = {},
) {
    val feed by library.feed.collectAsStateWithLifecycle()
    val query by library.query.collectAsStateWithLifecycle()
    val search by library.search.collectAsStateWithLifecycle()
    val unplaced by library.unplaced.collectAsStateWithLifecycle()
    val city by library.city.collectAsStateWithLifecycle()
    val browse by library.browse.collectAsStateWithLifecycle()
    val cities by library.cities.collectAsStateWithLifecycle()
    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    val term = query.trim()
    Scaffold(
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection).testTag("library_home"),
        topBar = {
            LargeTopAppBar(
                title = { Text(stringResource(R.string.navigation_library), Modifier.semantics { heading() }) },
                actions = actions,
                scrollBehavior = scroll,
            )
        },
    ) { padding ->
        LazyColumn(
            Modifier.fillMaxSize(),
            state = rememberLazyListState(),
            contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = padding.calculateTopPadding() + 4.dp, bottom = padding.calculateBottomPadding() + 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (term.isEmpty() && city == null) {
                item(key = "header", contentType = "header") { header() }
            }
            item(key = "search", contentType = "search") { TypingLog { SearchField(query) { note("text '$it'"); library.setQuery(it) } } }
            val chipSource = if (term.isEmpty()) feed.rows else (search.display(term) as? LibrarySearch.Display.Items)?.rows.orEmpty()
            val chips = LibraryBrowse.cityChips(chipSource, city)
            if (chips.isNotEmpty()) {
                item(key = "city-chips", contentType = "chips") { CityChips(chips, city, browse.loaded?.first == city, library::selectCity) }
            }
            when {
                term.isNotEmpty() -> searchResults(term, search, city, library::retrySearch, open)
                city != null -> cityBrowse(LibraryBrowse.browsed(feed.rows, city, browse.loaded), feed.failed || browse.failed, open) {
                    if (feed.failed) library.retryFeed()
                    if (browse.failed) library.retryBrowse()
                }
                else -> homeSections(library, feed, (cities as? LibraryViewModel.CitiesState.Loaded)?.cities.orEmpty(), cities is LibraryViewModel.CitiesState.Failed, unplaced, open, openLink)
            }
        }
    }
}

@Composable
fun BackButton(onBack: () -> Unit) {
    IconButton(onClick = onBack, modifier = Modifier.testTag("back")) {
        Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.common_back))
    }
}

private fun note(message: String) { android.util.Log.i("TYPING", message) }

private class LoggedConnection(target: android.view.inputmethod.InputConnection) : android.view.inputmethod.InputConnectionWrapper(target, true) {
    private fun around() = "'${getTextBeforeCursor(20, 0)}|${getTextAfterCursor(20, 0)}'"
    override fun commitText(text: CharSequence?, newCursorPosition: Int): Boolean { note("ime commitText '$text' at ${around()}"); return super.commitText(text, newCursorPosition) }
    override fun setComposingText(text: CharSequence?, newCursorPosition: Int): Boolean { note("ime setComposingText '$text' at ${around()}"); return super.setComposingText(text, newCursorPosition) }
    override fun setComposingRegion(start: Int, end: Int): Boolean { note("ime setComposingRegion $start-$end at ${around()}"); return super.setComposingRegion(start, end) }
    override fun setSelection(start: Int, end: Int): Boolean { note("ime setSelection $start-$end at ${around()}"); return super.setSelection(start, end) }
    override fun finishComposingText(): Boolean { note("ime finishComposingText at ${around()}"); return super.finishComposingText() }
    override fun sendKeyEvent(event: android.view.KeyEvent): Boolean { note("ime sendKeyEvent ${event.action} ${event.keyCode} at ${around()}"); return super.sendKeyEvent(event) }
}

@OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)
@Composable
private fun TypingLog(content: @Composable () -> Unit) {
    androidx.compose.ui.platform.InterceptPlatformTextInput({ request, next ->
        next.startInputMethod(androidx.compose.ui.platform.PlatformTextInputMethodRequest { info ->
            request.createInputConnection(info).let {
                note("connection created, selection ${info.initialSelStart}-${info.initialSelEnd}")
                LoggedConnection(it)
            }
        })
    }) { content() }
}

@Composable
private fun SearchField(query: String, onChange: (String) -> Unit) {
    val focus = LocalFocusManager.current
    TextField(
        value = query,
        onValueChange = onChange,
        placeholder = { Text(stringResource(R.string.search_placeholder)) },
        leadingIcon = { Icon(Icons.Filled.Search, null) },
        trailingIcon = {
            if (query.isNotEmpty()) {
                IconButton(onClick = { onChange("") }, modifier = Modifier.testTag("library_search_clear")) { Icon(Icons.Filled.Clear, stringResource(R.string.search_clear)) }
            }
        },
        singleLine = true,
        shape = RoundedCornerShape(28.dp),
        colors = TextFieldDefaults.colors(
            focusedIndicatorColor = androidx.compose.ui.graphics.Color.Transparent,
            unfocusedIndicatorColor = androidx.compose.ui.graphics.Color.Transparent,
            focusedContainerColor = MaterialTheme.colorScheme.surfaceContainer,
            unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainer,
        ),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("library_search")
            .onPreviewKeyEvent { event ->
                if (event.nativeKeyEvent.action == 0) note("key ${event.nativeKeyEvent.keyCode} pressed ${android.os.SystemClock.uptimeMillis() - event.nativeKeyEvent.eventTime}ms ago")
                false
            },
    )
}

private fun LazyListScope.homeSections(
    library: LibraryViewModel,
    feed: LibraryFeed,
    cities: List<LibraryCity>,
    citiesFailed: Boolean,
    unplaced: String?,
    open: (LibraryRoute) -> Unit,
    openLink: (String) -> Unit,
) {
    val rows = feed.rows
    if (unplaced != null && rows.any { it.id == unplaced && it.needsReview }) {
        item(key = "unplaced", contentType = "toast") { UnplacedToast({ open(LibraryRoute.Item(unplaced, from = "home")) }, library::dismissUnplaced) }
    }
    item(key = "shortcuts", contentType = "shortcuts") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Shortcut(stringResource(R.string.homePlaces_allSaves), ShelvrIcons.Bookmark, "library_all_saves", Modifier.weight(1f)) { open(LibraryRoute.Saves) }
            Shortcut(stringResource(R.string.homePlaces_cities), ShelvrIcons.City, "library_cities", Modifier.weight(1f)) { open(LibraryRoute.Cities) }
        }
    }
    if (rows.any { it.needsReview } || feed.hasMore) {
        item(key = "review", contentType = "shortcut") {
            Shortcut(stringResource(R.string.homePlaces_withoutPlace), ShelvrIcons.NoPlace, "library_review", horizontal = true) { open(LibraryRoute.Review) }
        }
    }
    if (feed.loading) {
        items(4, key = { "skeleton-$it" }, contentType = { "skeleton" }) { index ->
            val alpha = skeletonAlpha()
            SkeletonSaveRow(featured = true, alpha = alpha, announce = index == 0)
        }
    }
    if (feed.pages.isNotEmpty() && rows.isEmpty()) {
        item(key = "empty", contentType = "empty") { EmptyLibrary(library) }
    }
    val recents = rows.filterNot { it.needsReview }.take(RECENTS)
    if (recents.isNotEmpty()) {
        item(key = "recents", contentType = "heading") {
            Text(
                stringResource(R.string.homePlaces_recents),
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.padding(top = 8.dp).semantics { heading() },
            )
        }
        for ((day, saves) in LibrarySave.days(recents, ZoneId.systemDefault())) {
            item(key = "day-$day", contentType = "day") { DayHeading(dayTitle(day)) }
            items(saves, key = { it.id }, contentType = { "featured" }) { save ->
                FeaturedSave(save, places = false) { open(LibraryRoute.Item(save.id, from = "home")) }
            }
        }
    }
    if (cities.isNotEmpty()) {
        item(key = "cities", contentType = "cities") {
            CitiesCarousel(cities.take(CAROUSEL_CITIES), { open(LibraryRoute.Cities) }) { openLink("/city/${Uri.encode(it)}") }
        }
    }
    item(key = "social", contentType = "shortcuts") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Shortcut(stringResource(R.string.navigation_trips), Icons.Filled.DateRange, "library_trips", Modifier.weight(1f)) { openLink("/trips") }
            Shortcut(stringResource(R.string.homePlaces_collections), Icons.Filled.Person, "library_collections", Modifier.weight(1f)) { openLink("/collections") }
            Shortcut(stringResource(R.string.passport_title), Icons.Filled.Star, "library_passport", Modifier.weight(1f)) { openLink("/passport") }
        }
    }
    if (feed.failed || citiesFailed) {
        item(key = "retry", contentType = "retry") {
            RetryMessage({
                if (feed.failed) library.retryFeed()
                if (citiesFailed) library.retryCities()
            })
        }
    }
}

private fun LazyListScope.cityBrowse(saves: List<LibrarySave>, failed: Boolean, open: (LibraryRoute) -> Unit, retry: () -> Unit) {
    if (failed) {
        item(key = "browse-retry", contentType = "retry") { RetryMessage(retry) }
    }
    items(saves, key = { "browse-${it.id}" }, contentType = { "featured" }) { save ->
        FeaturedSave(save, places = true) { open(LibraryRoute.Item(save.id, from = "home")) }
    }
}

private fun LazyListScope.searchResults(term: String, search: LibrarySearch, city: String?, retry: () -> Unit, open: (LibraryRoute) -> Unit) {
    when (val display = search.display(term)) {
        LibrarySearch.Display.Loading -> item(key = "search-loading") { CenteredLoading(Modifier.padding(32.dp)) }
        LibrarySearch.Display.Failure -> item(key = "search-failed") {
            RetryMessage(retry, title = stringResource(R.string.errors_searchTitle))
        }
        is LibrarySearch.Display.Items -> {
            val shown = LibraryBrowse.inCity(display.rows, city)
            if (shown.isEmpty()) {
                item(key = "search-none") {
                    val message = if (city != null) {
                        copy(R.string.search_noResultsInCity, "city" to city, "query" to term)
                    } else {
                        copy(R.string.search_noResults, "query" to term)
                    }
                    Message(message, Modifier.testTag("search_none"))
                }
            }
            if (display.rows.size >= LibrarySearch.RESULT_LIMIT) {
                item(key = "search-limit") {
                    Text(stringResource(R.string.search_resultLimit), style = MaterialTheme.typography.bodySmall)
                }
            }
            items(shown, key = { "result-${it.id}" }, contentType = { "featured" }) { save ->
                FeaturedSave(save, places = true) { open(LibraryRoute.Item(save.id, from = "home")) }
            }
        }
    }
}

@Composable
private fun CityChips(chips: List<String>, selected: String?, loaded: Boolean, select: (String) -> Unit) {
    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth().testTag(if (loaded) "city_chips_loaded" else "city_chips")) {
        items(chips, key = { it }) { name ->
            val chosen = name == selected
            FilterChip(
                selected = chosen,
                onClick = { select(name) },
                label = { Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                modifier = Modifier.heightIn(min = 48.dp).testTag(if (chosen) "city_chip_selected" else "city_chip"),
            )
        }
    }
}

@Composable
fun DayHeading(title: String, modifier: Modifier = Modifier) {
    Text(
        title,
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = modifier.semantics { heading() },
    )
}

@Composable
private fun FeaturedSave(save: LibrarySave, places: Boolean, onClick: () -> Unit) {
    FeaturedCard(Modifier.clickable(onClick = onClick).testTag("save_row")) {
        SaveRow(save, Modifier.padding(10.dp), featured = true, places = places)
    }
}

@Composable
private fun Shortcut(
    title: String,
    icon: ImageVector,
    tag: String,
    modifier: Modifier = Modifier,
    horizontal: Boolean = false,
    onClick: () -> Unit,
) {
    FeaturedCard(modifier.clickable(onClick = onClick).testTag(tag)) {
        val content = @Composable {
            Icon(icon, null, Modifier.size(if (horizontal) 20.dp else 24.dp), tint = MaterialTheme.colorScheme.primary)
            Text(title, style = if (horizontal) MaterialTheme.typography.titleSmall else MaterialTheme.typography.titleMedium)
        }
        if (horizontal) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) { content() }
        } else {
            Column(
                Modifier.fillMaxWidth().heightIn(min = 84.dp).padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) { content() }
        }
    }
}

@Composable
private fun UnplacedToast(onOpen: () -> Unit, onDismiss: () -> Unit) {
    Surface(
        color = MaterialTheme.colorScheme.primaryContainer,
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.fillMaxWidth().testTag("unplaced_toast"),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier.weight(1f).clickable(onClick = onOpen).heightIn(min = 48.dp).padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Icon(ShelvrIcons.NoPlace, null, Modifier.size(20.dp))
                Text(stringResource(R.string.homePlaces_toastNoPlace), style = MaterialTheme.typography.bodyMedium)
            }
            IconButton(onClick = onDismiss) { Icon(Icons.Filled.Close, stringResource(R.string.common_dismiss)) }
        }
    }
}

@Composable
private fun EmptyLibrary(library: LibraryViewModel) {
    val canReset by library.canResetFixtures.collectAsStateWithLifecycle()
    val resetting by library.resetting.collectAsStateWithLifecycle()
    val resetFailed by library.resetFailed.collectAsStateWithLifecycle()
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth().testTag("library_empty")) {
        Message(stringResource(R.string.homePlaces_emptyTitle), body = stringResource(R.string.homePlaces_emptyBody), icon = ShelvrIcons.Bookmark)
        if (canReset) {
            OutlinedButton(onClick = library::resetFixtures, enabled = !resetting, modifier = Modifier.testTag("reset_fixtures")) {
                Text(stringResource(if (resetting) R.string.dev_resetting else R.string.dev_resetFixtures))
            }
            if (resetFailed) {
                Text(stringResource(R.string.dev_resetFailed), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

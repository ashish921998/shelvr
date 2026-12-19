package app.shelvr.save.shell

import androidx.activity.compose.BackHandler
import androidx.compose.animation.Crossfade
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.navigation3.rememberViewModelStoreNavEntryDecorator
import androidx.navigation3.runtime.NavEntry
import androidx.navigation3.runtime.rememberSaveableStateHolderNavEntryDecorator
import androidx.navigation3.ui.NavDisplay
import app.shelvr.kit.links.AppLink
import app.shelvr.kit.links.HomeTab
import app.shelvr.kit.links.ShellState
import app.shelvr.save.R
import app.shelvr.save.SessionViewModel
import app.shelvr.save.library.ReviewPromptObserver
import app.shelvr.save.pro.BillingDestination
import app.shelvr.save.pro.BillingSheet
import app.shelvr.save.pro.CancelSurveyDelivery
import app.shelvr.save.pro.PhotoSaveScreen
import app.shelvr.save.pro.ProViewModel
import app.shelvr.save.pro.TrialReminderObserver
import app.shelvr.save.pro.activityPro
import app.shelvr.save.saving.PasteLinkSheet

private sealed interface ShellKey {
    data object Home : ShellKey

    data class Screen(val arrival: Int, val depth: Int, val link: AppLink) : ShellKey {
        fun isTop(shell: ShellViewModel): Boolean {
            val stack = shell.state.value.stack
            return shell.arrival.value == arrival && stack.size == depth + 1 && stack.last() == link
        }

        fun leave(shell: ShellViewModel) = shell.leave(arrival, depth, link)
    }
}

@Composable
fun SignedInShell(session: SessionViewModel, shell: ShellViewModel, account: String, openUrl: (String) -> Unit) {
    val state by shell.state.collectAsStateWithLifecycle()
    val arrival by shell.arrival.collectAsStateWithLifecycle()
    val returnedFromSave by shell.returnedFromSave.collectAsStateWithLifecycle()
    var homeFocused by remember { mutableStateOf(false) }

    val keys = remember(state.stack, arrival) {
        listOf<ShellKey>(ShellKey.Home) + state.stack.mapIndexed { depth, link -> ShellKey.Screen(arrival, depth, link) }
    }
    BackHandler(enabled = state.stack.isEmpty() && state.tab != HomeTab.MAP) { shell.back() }
    val pro = activityPro()
    TrialReminderObserver(pro, home = state.tab == HomeTab.LIBRARY && state.stack.isEmpty())
    CancelSurveyDelivery(pro)
    ReviewPromptObserver(returnedFromSave && !homeFocused && state.stack.isEmpty() && state.overlays.isEmpty() && !state.billing && !pro.surveyShowing)
    NavDisplay(
        backStack = keys,
        onBack = { shell.back() },
        entryDecorators = listOf(
            rememberSaveableStateHolderNavEntryDecorator(),
            rememberViewModelStoreNavEntryDecorator(),
        ),
        entryProvider = { key ->
            when (key) {
                ShellKey.Home -> NavEntry<ShellKey>(key) { Home(state, shell, account, pro) { homeFocused = it } }
                is ShellKey.Screen -> NavEntry<ShellKey>(key) {
                    Destination(key.link, session, shell, account, openUrl, { key.isTop(shell) }) { key.leave(shell) }
                }
            }
        },
    )
    state.shownOverlays.forEach { entry ->
        key(entry.id) {
            val close = { shell.close(entry.id) }
            if (entry.link.path.first() == "add") PasteLinkSheet(onDismiss = close, onSaved = shell::spotsSaved) else PhotoSaveScreen(pro, onDone = close)
        }
    }
    if (state.billing) BillingSheet(BillingDestination.PAYWALL, pro, onDismiss = shell::closeBilling, onConfirmed = pro::retry)
}

@Composable
private fun Home(state: ShellState, shell: ShellViewModel, account: String, pro: ProViewModel, onFocus: (Boolean) -> Unit) {
    var mapCity by rememberSaveable { mutableStateOf<String?>(null) }
    val savedLink by shell.savedLink.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    LinkSavedSnackbar(savedLink, snackbar, shown = shell::savedLinkShown, view = shell::open)
    Scaffold(
        modifier = Modifier.onFocusChanged { onFocus(it.hasFocus) },
        snackbarHost = { SnackbarHost(snackbar) },
        bottomBar = {
            HomeBar(
                tab = state.tab,
                calendar = { shell.select(HomeTab.CALENDAR) },
                toggle = { shell.select(if (state.tab == HomeTab.MAP) HomeTab.LIBRARY else HomeTab.MAP) },
                add = { shell.open("/add-spots") },
                goOut = { shell.goOut(mapCity) },
            )
        },
    ) { padding ->
        val tabs = rememberSaveableStateHolder()
        Crossfade(targetState = state.tab, label = "tab") { tab ->
            tabs.SaveableStateProvider(tab.name) {
                when (tab) {
                    HomeTab.MAP -> MapTab(account, padding, onCityInView = { mapCity = it }, open = shell::open)
                    HomeTab.LIBRARY -> LibraryTab(padding, open = shell::open, pro = pro, home = state.stack.isEmpty())
                    HomeTab.CALENDAR -> CalendarTab(padding, mapCity, open = shell::open)
                }
            }
        }
    }
}

@Composable
private fun HomeBar(tab: HomeTab, calendar: () -> Unit, toggle: () -> Unit, add: () -> Unit, goOut: () -> Unit) {
    val other = if (tab == HomeTab.MAP) HomeTab.LIBRARY else HomeTab.MAP
    val otherLabel = stringResource(if (other == HomeTab.MAP) R.string.navigation_map else R.string.navigation_library)
    NavigationBar(containerColor = MaterialTheme.colorScheme.surfaceContainer) {
        NavigationBarItem(
            selected = tab == HomeTab.CALENDAR,
            onClick = calendar,
            icon = { Icon(Icons.Filled.DateRange, contentDescription = null) },
            label = { Text(stringResource(R.string.navigation_calendar)) },
            modifier = Modifier.testTag("tab_calendar"),
        )
        NavigationBarItem(
            selected = false,
            onClick = toggle,
            icon = {
                Icon(
                    painterResource(if (other == HomeTab.MAP) R.drawable.ic_map else R.drawable.ic_library),
                    contentDescription = null,
                )
            },
            label = { Text(otherLabel) },
            modifier = Modifier.testTag("tab_toggle"),
        )
        NavigationBarItem(
            selected = false,
            onClick = add,
            icon = {
                Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.primary) {
                    Icon(
                        painterResource(R.drawable.ic_add),
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onPrimary,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
                    )
                }
            },
            label = { Text(stringResource(R.string.action_add)) },
            modifier = Modifier.testTag("add_spots"),
        )
        NavigationBarItem(
            selected = false,
            onClick = goOut,
            icon = { Icon(painterResource(R.drawable.ic_go_out), contentDescription = null) },
            label = { Text(stringResource(R.string.action_go_out)) },
            modifier = Modifier.testTag("go_out"),
        )
    }
}

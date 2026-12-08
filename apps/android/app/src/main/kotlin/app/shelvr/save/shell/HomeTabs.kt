package app.shelvr.save.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import app.shelvr.kit.city.PlanLink
import app.shelvr.save.R
import app.shelvr.save.library.LibraryHomeScreen
import app.shelvr.save.library.activityLibrary
import app.shelvr.save.map.MapScreen
import app.shelvr.save.pro.CancelSurveyCard
import app.shelvr.save.pro.ProViewModel
import app.shelvr.save.saving.PasteLinkSheet
import app.shelvr.save.saving.RecentSaves

@Composable
fun MapTab(account: String, padding: PaddingValues, onCityInView: (String?) -> Unit, open: (String) -> Unit, calendar: () -> Unit) {
    val bottom = PaddingValues(bottom = padding.calculateBottomPadding())
    Box(Modifier.fillMaxSize().padding(bottom).consumeWindowInsets(bottom).testTag("map_tab")) {
        key(account) {
            MapScreen(account, onCityInView, open) {
                CalendarButton(calendar)
                IconButton(onClick = { open("/profile") }, modifier = Modifier.testTag("open_profile")) {
                    Icon(painterResource(R.drawable.ic_profile), contentDescription = stringResource(R.string.navigation_profile))
                }
            }
        }
    }
}

@Composable
fun LibraryTab(padding: PaddingValues, open: (String) -> Unit, pro: ProViewModel, home: Boolean, calendar: () -> Unit) {
    var pasting by rememberSaveable { mutableStateOf(false) }
    val bottom = PaddingValues(bottom = padding.calculateBottomPadding())
    Box(Modifier.fillMaxSize().padding(bottom).consumeWindowInsets(bottom).testTag("library_tab")) {
        LibraryHomeScreen(
            activityLibrary(),
            open = { open(it.link) },
            openLink = open,
            actions = {
                CalendarButton(calendar)
                IconButton(onClick = { open("/profile") }, modifier = Modifier.testTag("open_profile")) {
                    Icon(painterResource(R.drawable.ic_profile), contentDescription = stringResource(R.string.navigation_profile))
                }
            },
            header = {
                Column {
                    CancelSurveyCard(pro, home)
                    Button(
                        onClick = { pasting = true },
                        modifier = Modifier.fillMaxWidth().testTag("open_paste_link"),
                    ) { Text(stringResource(R.string.capture_articleTitle)) }
                    RecentSaves()
                }
            },
        )
    }
    if (pasting) PasteLinkSheet(onDismiss = { pasting = false })
}

@Composable
private fun CalendarButton(open: () -> Unit) {
    IconButton(onClick = open, modifier = Modifier.testTag("open_calendar")) {
        Icon(Icons.Filled.DateRange, contentDescription = stringResource(R.string.navigation_calendar))
    }
}

fun calendarLink(city: String?): String = "/calendar" + city?.takeIf { it.isNotEmpty() }?.let { "?city=" + PlanLink.encode(it) }.orEmpty()

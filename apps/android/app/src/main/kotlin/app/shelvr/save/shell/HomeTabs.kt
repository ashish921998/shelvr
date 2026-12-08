package app.shelvr.save.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import app.shelvr.save.R
import app.shelvr.save.city.CalendarScreen
import app.shelvr.save.library.LibraryHomeScreen
import app.shelvr.save.library.activityLibrary
import app.shelvr.save.map.MapScreen
import app.shelvr.save.pro.CancelSurveyCard
import app.shelvr.save.pro.ProViewModel
import app.shelvr.save.saving.RecentSaves

@Composable
fun MapTab(account: String, padding: PaddingValues, onCityInView: (String?) -> Unit, open: (String) -> Unit) {
    val bottom = PaddingValues(bottom = padding.calculateBottomPadding())
    Box(Modifier.fillMaxSize().padding(bottom).consumeWindowInsets(bottom).testTag("map_tab")) {
        key(account) {
            MapScreen(account, onCityInView, open) { ProfileButton(open) }
        }
    }
}

@Composable
fun LibraryTab(padding: PaddingValues, open: (String) -> Unit, pro: ProViewModel, home: Boolean) {
    val bottom = PaddingValues(bottom = padding.calculateBottomPadding())
    Box(Modifier.fillMaxSize().padding(bottom).consumeWindowInsets(bottom).testTag("library_tab")) {
        LibraryHomeScreen(
            activityLibrary(),
            open = { open(it.link) },
            openLink = open,
            actions = { ProfileButton(open) },
            header = {
                Column {
                    CancelSurveyCard(pro, home)
                    Button(
                        onClick = { open("/add") },
                        modifier = Modifier.fillMaxWidth().testTag("open_paste_link"),
                    ) { Text(stringResource(R.string.capture_articleTitle)) }
                    RecentSaves()
                }
            },
        )
    }
}

@Composable
fun CalendarTab(padding: PaddingValues, city: String?, open: (String) -> Unit) {
    val bottom = PaddingValues(bottom = padding.calculateBottomPadding())
    Box(Modifier.fillMaxSize().padding(bottom).consumeWindowInsets(bottom).testTag("calendar_tab")) {
        CalendarScreen(city, open) { ProfileButton(open) }
    }
}

@Composable
private fun ProfileButton(open: (String) -> Unit) {
    IconButton(onClick = { open("/profile") }, modifier = Modifier.testTag("open_profile")) {
        Icon(painterResource(R.drawable.ic_profile), contentDescription = stringResource(R.string.navigation_profile))
    }
}

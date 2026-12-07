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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import app.shelvr.save.R
import app.shelvr.save.library.LibraryHomeScreen
import app.shelvr.save.library.activityLibrary
import app.shelvr.save.map.MapScreen
import app.shelvr.save.pro.CancelSurveyCard
import app.shelvr.save.pro.ProViewModel
import app.shelvr.save.saving.PasteLinkSheet
import app.shelvr.save.saving.RecentSaves

@Composable
fun MapTab(account: String, padding: PaddingValues, onCityInView: (String?) -> Unit, open: (String) -> Unit) {
    val bottom = PaddingValues(bottom = padding.calculateBottomPadding())
    Box(Modifier.fillMaxSize().padding(bottom).consumeWindowInsets(bottom).testTag("map_tab")) {
        key(account) {
            MapScreen(account, onCityInView, open) {
                IconButton(onClick = { open("/profile") }, modifier = Modifier.testTag("open_profile")) {
                    Icon(painterResource(R.drawable.ic_profile), contentDescription = stringResource(R.string.navigation_profile))
                }
            }
        }
    }
}

@Composable
fun LibraryTab(padding: PaddingValues, open: (String) -> Unit, pro: ProViewModel, home: Boolean) {
    var pasting by rememberSaveable { mutableStateOf(false) }
    val bottom = PaddingValues(bottom = padding.calculateBottomPadding())
    Box(Modifier.fillMaxSize().padding(bottom).consumeWindowInsets(bottom).testTag("library_tab")) {
        LibraryHomeScreen(
            activityLibrary(),
            open = { open(it.link) },
            openLink = open,
            actions = {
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

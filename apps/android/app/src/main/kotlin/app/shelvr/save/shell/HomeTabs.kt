package app.shelvr.save.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.shelvr.save.R
import app.shelvr.save.saving.PasteLinkSheet
import app.shelvr.save.saving.RecentSaves

@Composable
fun MapTab(padding: PaddingValues, onCityInView: (String?) -> Unit, open: (String) -> Unit) {
    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceContainer).testTag("map_tab")) {
        Column(
            Modifier.fillMaxSize().padding(padding).padding(32.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(stringResource(R.string.navigation_map), style = MaterialTheme.typography.headlineMedium)
            Spacer(Modifier.height(8.dp))
            Text(
                stringResource(R.string.map_placeholder),
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
        }
        FilledTonalIconButton(
            onClick = { open("/profile") },
            modifier = Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(12.dp).testTag("open_profile"),
        ) {
            Icon(painterResource(R.drawable.ic_profile), contentDescription = stringResource(R.string.navigation_profile))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LibraryTab(padding: PaddingValues, open: (String) -> Unit) {
    var pasting by rememberSaveable { mutableStateOf(false) }
    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    Column(Modifier.fillMaxSize().nestedScroll(scroll.nestedScrollConnection).testTag("library_tab")) {
        LargeTopAppBar(
            title = { Text(stringResource(R.string.navigation_library)) },
            actions = {
                IconButton(onClick = { open("/profile") }, modifier = Modifier.testTag("open_profile")) {
                    Icon(painterResource(R.drawable.ic_profile), contentDescription = stringResource(R.string.navigation_profile))
                }
            },
            scrollBehavior = scroll,
        )
        Column(Modifier.padding(bottom = padding.calculateBottomPadding()).padding(horizontal = 16.dp)) {
            Text(
                stringResource(R.string.library_placeholder),
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Button(
                onClick = { pasting = true },
                modifier = Modifier.fillMaxWidth().padding(top = 16.dp).testTag("open_paste_link"),
            ) { Text(stringResource(R.string.capture_articleTitle)) }
            RecentSaves()
        }
    }
    if (pasting) PasteLinkSheet(onDismiss = { pasting = false })
}

package app.shelvr.save.shell

import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import app.shelvr.kit.city.PlanLink
import app.shelvr.kit.links.AppLink
import app.shelvr.save.R
import app.shelvr.save.SessionViewModel
import app.shelvr.save.account.AccountDestination
import app.shelvr.save.city.CityFlow
import app.shelvr.save.city.CityRoute
import app.shelvr.save.library.LibraryCitiesScreen
import app.shelvr.save.library.LibraryItemScreen
import app.shelvr.save.library.LibraryListScreen
import app.shelvr.save.library.LibraryRoute
import app.shelvr.save.library.PlaceEditorScreen
import app.shelvr.save.library.activityLibrary
import app.shelvr.save.pro.PersonalAccess
import app.shelvr.save.saving.AddSpotsScreen
import app.shelvr.save.saving.HowToShareScreen
import app.shelvr.save.social.SocialDestination
import app.shelvr.save.social.SocialRoute

@Composable
fun Destination(
    link: AppLink,
    session: SessionViewModel,
    shell: ShellViewModel,
    account: String,
    openUrl: (String) -> Unit,
    isTop: () -> Boolean,
) {
    val library = LibraryRoute.from(link)
    val city = PlanLink.parse(link.route)?.let(CityRoute::from)
    val social = SocialRoute.from(link)
    when {
        link.path.firstOrNull() == "profile" || link.path == listOf("settings") -> {
            val page = if (link.path == listOf("settings")) "settings" else link.path.getOrNull(1)
            val title = when (page) {
                "settings" -> R.string.profile_settings
                "feedback" -> R.string.feedback_open
                else -> R.string.navigation_profile
            }
            DestinationScaffold(stringResource(title), shell::back) {
                AccountDestination(page, session, account, shell::open, openUrl)
            }
        }
        link.path == listOf("add-spots") -> DestinationScaffold(stringResource(R.string.addSheet_title), shell::back) {
            PersonalAccess(shell::back) { AddSpotsScreen(shell::open) }
        }
        link.path == listOf("how-to-share") -> DestinationScaffold(stringResource(R.string.addSheet_howToShare), shell::back) {
            PersonalAccess(shell::back) { HowToShareScreen() }
        }
        library != null -> LibraryDestination(library, shell, openUrl, isTop)
        city != null -> CityFlow(city, onExit = shell::back, openOther = shell::open)
        social != null -> SocialDestination(social, shell::open, { shell.back(); shell.open(it) }, shell::back, isTop)
        else -> PlaceholderDestination(link, shell::back)
    }
}

@Composable
private fun LibraryDestination(route: LibraryRoute, shell: ShellViewModel, openUrl: (String) -> Unit, isTop: () -> Boolean) {
    val library = activityLibrary()
    val open: (LibraryRoute) -> Unit = { shell.open(it.link) }
    val leave: () -> Unit = { if (isTop()) shell.back() }
    when (route) {
        LibraryRoute.Saves -> LibraryListScreen(library, review = false, open, shell::back)
        LibraryRoute.Review -> LibraryListScreen(library, review = true, open, shell::back)
        LibraryRoute.Cities -> LibraryCitiesScreen(library, shell::back) { shell.open("/city/${Uri.encode(it)}") }
        is LibraryRoute.Item -> LibraryItemScreen(route.id, library.repository, open, shell::back, leave, openUrl, shell::open, route.from)
        is LibraryRoute.EditPlaces -> PlaceEditorScreen(route.id, library.repository, shell::back, leave)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DestinationScaffold(title: String, back: () -> Unit, content: @Composable () -> Unit) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title) },
                navigationIcon = {
                    IconButton(onClick = back, modifier = Modifier.testTag("navigate_back")) {
                        Icon(painterResource(R.drawable.ic_back), contentDescription = stringResource(R.string.navigation_back))
                    }
                },
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding)) { content() }
    }
}

@Composable
private fun PlaceholderDestination(link: AppLink, back: () -> Unit) {
    DestinationScaffold(link.path.firstOrNull().orEmpty(), back) {
        Column(Modifier.padding(horizontal = 16.dp).testTag("destination")) {
            Text(
                stringResource(R.string.destination_placeholder),
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(12.dp))
            Text(
                link.route,
                fontFamily = FontFamily.Monospace,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.testTag("destination_route"),
            )
        }
    }
}

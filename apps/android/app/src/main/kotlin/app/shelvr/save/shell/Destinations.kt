package app.shelvr.save.shell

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
import app.shelvr.save.SignedInScreen
import app.shelvr.save.city.CityFlow
import app.shelvr.save.city.CityRoute

@Composable
fun Destination(link: AppLink, session: SessionViewModel, shell: ShellViewModel, account: String) {
    val city = PlanLink.parse(link.route)?.let(CityRoute::from)
    when {
        link.path.firstOrNull() == "profile" -> DestinationScaffold(stringResource(R.string.navigation_profile), shell::back) {
            SignedInScreen(session, account) { shell.open("/cities") }
        }
        city != null -> CityFlow(city, onExit = shell::back, openOther = shell::open)
        else -> PlaceholderDestination(link, shell::back)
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

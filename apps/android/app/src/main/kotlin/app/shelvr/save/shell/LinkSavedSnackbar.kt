package app.shelvr.save.shell

import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.res.stringResource
import app.shelvr.save.R
import app.shelvr.save.library.LibraryRoute
import kotlinx.coroutines.withTimeoutOrNull

private const val LINK_SAVED_MS = 8_000L

@Composable
fun LinkSavedSnackbar(id: String?, host: SnackbarHostState, shown: (String) -> Unit, view: (String) -> Unit) {
    val message = stringResource(R.string.capture_linkSaved)
    val action = stringResource(R.string.capture_viewSave)
    val timeout = LocalAccessibilityManager.current
        ?.calculateRecommendedTimeoutMillis(LINK_SAVED_MS, containsIcons = true, containsText = true, containsControls = true)
        ?: LINK_SAVED_MS
    LaunchedEffect(id) {
        val saved = id ?: return@LaunchedEffect
        val result = try {
            withTimeoutOrNull(timeout) {
                host.showSnackbar(message, actionLabel = action, withDismissAction = true, duration = SnackbarDuration.Indefinite)
            }
        } finally {
            shown(saved)
        }
        if (result == SnackbarResult.ActionPerformed) view(LibraryRoute.Item(saved).link)
    }
}

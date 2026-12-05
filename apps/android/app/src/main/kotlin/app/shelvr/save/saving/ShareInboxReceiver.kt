package app.shelvr.save.saving

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.shelvr.kit.saving.ShareInboxProcessor
import app.shelvr.save.R

@Composable
fun ShareInboxReceiver(saving: SavingViewModel = viewModel()) {
    val context = LocalContext.current
    val failure by saving.failure.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { saving.foregroundChanged(true) }
    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { saving.foregroundChanged(false) }
    LaunchedEffect(saving) {
        saving.savedShares.collect { Toast.makeText(context, R.string.share_success, Toast.LENGTH_SHORT).show() }
    }
    failure?.let { FailureDialog(it, saving, context) }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun FailureDialog(failure: ShareInboxProcessor.Failure, saving: SavingViewModel, context: Context) {
    val share = failure.share
    AlertDialog(
        onDismissRequest = saving::dismiss,
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("share_failure"),
        title = { Text(stringResource(R.string.share_single_failure)) },
        text = { Text(stringResource(message(failure.copyKey))) },
        confirmButton = {
            when {
                failure.canRecoverNote && share != null -> TextButton(
                    onClick = { saving.copyNote(share) { copyToClipboard(context, it) } },
                    modifier = Modifier.testTag("share_copy_note"),
                ) { Text(stringResource(R.string.share_copy_note)) }
                failure.requiresPro -> Unit
                else -> TextButton(onClick = saving::retry, modifier = Modifier.testTag("share_retry")) {
                    Text(stringResource(R.string.common_try_again))
                }
            }
        },
        dismissButton = {
            if (!failure.canRecoverNote && share != null) {
                TextButton(onClick = { saving.discard(share) }, modifier = Modifier.testTag("share_delete")) {
                    Text(stringResource(R.string.common_delete))
                }
            }
            TextButton(onClick = saving::dismiss, modifier = Modifier.testTag("share_close")) {
                Text(stringResource(R.string.common_close))
            }
        },
    )
}

private fun message(copyKey: String): Int = when (copyKey) {
    "share.longNoteRecovery" -> R.string.share_long_note_recovery
    "freePlan.leftBody" -> R.string.free_plan_left_body
    else -> R.string.share_retry_help
}

private fun copyToClipboard(context: Context, text: String): Boolean {
    val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return false
    clipboard.setPrimaryClip(ClipData.newPlainText("Shelvr", text))
    return true
}

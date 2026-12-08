package app.shelvr.save.saving

import android.widget.Toast
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.SheetValue
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.shelvr.save.R
import app.shelvr.save.pro.BillingDestination
import app.shelvr.save.pro.BillingSheet
import app.shelvr.save.pro.PersonalAccess
import app.shelvr.save.pro.Pro
import app.shelvr.save.pro.activityPro
import app.shelvr.save.saving.SavingViewModel.PasteState

@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun PasteLinkSheet(onDismiss: () -> Unit, saving: SavingViewModel = viewModel()) {
    val close = {
        saving.releasePastedLink()
        onDismiss()
    }
    val context = LocalContext.current
    DisposableEffect(saving) {
        saving.pasteOpened()
        onDispose { saving.pasteClosed() }
    }
    val state by saving.paste.collectAsStateWithLifecycle()
    var input by rememberSaveable { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    val busy = state == PasteState.Saving
    val pro = activityPro()
    var plans by remember { mutableStateOf<Long?>(null) }
    LaunchedEffect(state) {
        if (state == PasteState.Saved) {
            Pro.funnel.resume("add")?.let { Pro.capture("paywall_blocked_action_resumed", it) }
            Toast.makeText(context, R.string.share_success, Toast.LENGTH_SHORT).show()
            close()
        }
    }
    ModalBottomSheet(
        onDismissRequest = close,
        sheetState = rememberBottomSheetState(SheetValue.Hidden, setOf(SheetValue.Hidden, SheetValue.Expanded)),
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("paste_link"),
    ) {
        PersonalAccess(close, busy = busy, pro = pro) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 24.dp).imePadding()) {
                LaunchedEffect(Unit) { focus.requestFocus() }
                Text(stringResource(R.string.capture_articleTitle), style = MaterialTheme.typography.titleLarge)
                Spacer(Modifier.padding(8.dp))
                OutlinedTextField(
                    value = input,
                    onValueChange = {
                        input = it
                        saving.releasePastedLink()
                        if (state != PasteState.Saving) saving.pasteShown()
                    },
                    enabled = !busy,
                    singleLine = true,
                    placeholder = { Text(stringResource(R.string.capture_linkPlaceholder)) },
                    supportingText = { Text(stringResource(R.string.capture_linkHint)) },
                    isError = error(state) != null,
                    keyboardOptions = KeyboardOptions(
                        capitalization = KeyboardCapitalization.None,
                        autoCorrectEnabled = false,
                        keyboardType = KeyboardType.Uri,
                        imeAction = ImeAction.Done,
                    ),
                    keyboardActions = KeyboardActions(onDone = { saving.savePastedLink(input) }),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus).testTag("paste_link_field"),
                )
                error(state)?.let {
                    Text(
                        stringResource(it),
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.padding(top = 4.dp).testTag("paste_link_error"),
                    )
                }
                if (state == PasteState.ProRequired) {
                    TextButton(
                        onClick = {
                            Pro.funnel.block("add")
                            plans = saving.holdPastedLink()
                        },
                        modifier = Modifier.testTag("paste_link_see_plans"),
                    ) { Text(stringResource(R.string.freePlan_seePlans)) }
                }
                Spacer(Modifier.padding(8.dp))
                Button(
                    onClick = { saving.savePastedLink(input) },
                    enabled = !busy && input.isNotBlank(),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("paste_link_save"),
                ) {
                    if (busy) {
                        CircularProgressIndicator(Modifier.heightIn(max = 20.dp), strokeWidth = 2.dp)
                    } else {
                        Text(stringResource(R.string.common_save), style = MaterialTheme.typography.titleMedium)
                    }
                }
            }
        }
    }
    plans?.let { ticket ->
        BillingSheet(
            BillingDestination.PAYWALL,
            pro,
            onDismiss = { plans = null },
            placement = "add",
            onConfirmed = { saving.resumePastedLink(ticket, input) },
            resumeAfterClose = true,
        )
    }
}

private fun error(state: PasteState): Int? = when (state) {
    PasteState.NotALink -> R.string.errors_notALink
    PasteState.ProRequired -> R.string.freePlan_leftBody
    PasteState.Failed -> R.string.errors_tryAgain
    else -> null
}

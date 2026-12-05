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
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.runtime.Composable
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
import app.shelvr.save.saving.SavingViewModel.PasteState

@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun PasteLinkSheet(onDismiss: () -> Unit, saving: SavingViewModel = viewModel()) {
    val context = LocalContext.current
    val state by saving.paste.collectAsStateWithLifecycle()
    var input by rememberSaveable { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    val busy = state == PasteState.Saving
    LaunchedEffect(Unit) { focus.requestFocus() }
    LaunchedEffect(state) {
        if (state == PasteState.Saved) {
            Toast.makeText(context, R.string.share_success, Toast.LENGTH_SHORT).show()
            saving.pasteShown()
            onDismiss()
        }
    }
    ModalBottomSheet(
        onDismissRequest = {
            saving.pasteShown()
            onDismiss()
        },
        sheetState = rememberBottomSheetState(SheetValue.Hidden, setOf(SheetValue.Hidden, SheetValue.Expanded)),
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("paste_link"),
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 24.dp).imePadding()) {
            Text(stringResource(R.string.capture_article_title), style = MaterialTheme.typography.titleLarge)
            Spacer(Modifier.padding(8.dp))
            OutlinedTextField(
                value = input,
                onValueChange = {
                    input = it
                    if (state != PasteState.Saving) saving.pasteShown()
                },
                enabled = !busy,
                singleLine = true,
                placeholder = { Text(stringResource(R.string.capture_link_placeholder)) },
                supportingText = { Text(stringResource(R.string.capture_link_hint)) },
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

private fun error(state: PasteState): Int? = when (state) {
    PasteState.NotALink -> R.string.errors_not_a_link
    PasteState.ProRequired -> R.string.free_plan_left_body
    PasteState.Failed -> R.string.errors_try_again
    else -> null
}

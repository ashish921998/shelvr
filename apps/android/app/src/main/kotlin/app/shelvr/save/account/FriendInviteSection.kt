package app.shelvr.save.account

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import app.shelvr.kit.invite.FriendInvite
import app.shelvr.kit.invite.InviteSlot
import app.shelvr.kit.invite.InviteState
import app.shelvr.kit.invite.RedeemAttempt
import app.shelvr.kit.invite.RedeemOutcome
import app.shelvr.kit.invite.RedeemResponse
import app.shelvr.save.R
import app.shelvr.save.city.shareText
import app.shelvr.save.platform.copy
import dev.convex.android.ConvexClientWithAuth
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

private enum class InviteSheetKind { SHARE, REDEEM }

private fun attemptMessage(attempt: RedeemAttempt): Int? = when (attempt) {
    RedeemAttempt.Idle, RedeemAttempt.Sending -> null
    RedeemAttempt.Failed -> R.string.friendInvite_redeemFailed
    is RedeemAttempt.Settled -> when (attempt.outcome) {
        RedeemOutcome.APPLIED -> R.string.friendInvite_applied
        RedeemOutcome.NOT_FOUND -> R.string.friendInvite_notFound
        RedeemOutcome.OWN_CODE -> R.string.friendInvite_ownCode
        RedeemOutcome.ALREADY_REDEEMED -> R.string.friendInvite_alreadyRedeemed
        RedeemOutcome.TOO_LATE -> R.string.friendInvite_tooLate
        RedeemOutcome.TRY_LATER -> R.string.friendInvite_tryLater
        RedeemOutcome.UNAVAILABLE -> R.string.friendInvite_unavailable
    }
}

class RedeemRequest(private val saved: SavedStateHandle) : ViewModel() {
    var attempt by mutableStateOf(RedeemAttempt.restore(saved[KEY] ?: RedeemAttempt.Idle.saved))
        private set
    private var job: Job? = null

    fun submit(send: suspend () -> String) {
        if (!attempt.canSubmit) return
        update(RedeemAttempt.Sending)
        job = viewModelScope.launch {
            update(
                try {
                    RedeemAttempt.Settled(RedeemOutcome.of(send()))
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    RedeemAttempt.Failed
                },
            )
        }
    }

    fun reset() {
        job?.cancel()
        update(RedeemAttempt.Idle)
    }

    private fun update(next: RedeemAttempt) {
        attempt = next
        saved[KEY] = next.saved
    }

    private companion object {
        const val KEY = "redeem_attempt"
    }
}

@Composable
internal fun FriendInviteRows(client: ConvexClientWithAuth<String>, account: String) {
    val state by produceState<InviteState?>(null, account) {
        client.subscribe<InviteState?>("invites:getInvite").collect { result -> result.onSuccess { value = it } }
    }
    var sheet by rememberSaveable { mutableStateOf<InviteSheetKind?>(null) }
    val invite = state ?: return
    val now by produceState(System.currentTimeMillis(), invite.redeemUntil) {
        value = System.currentTimeMillis()
        val wait = invite.millisUntilRedeemCloses(value) ?: return@produceState
        delay(wait)
        value = System.currentTimeMillis()
    }
    LinkRow(stringResource(R.string.friendInvite_row), "open_invite") { sheet = InviteSheetKind.SHARE }
    if (invite.canRedeem(now)) {
        LinkRow(stringResource(R.string.friendInvite_redeemRow), "open_redeem") { sheet = InviteSheetKind.REDEEM }
    }
    when (sheet) {
        InviteSheetKind.SHARE -> InviteSheet(client, invite) { sheet = null }
        InviteSheetKind.REDEEM -> RedeemSheet(client, viewModel(key = "redeem:$account")) { sheet = null }
        null -> Unit
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
private fun RedeemSheet(client: ConvexClientWithAuth<String>, request: RedeemRequest, close: () -> Unit) {
    var code by rememberSaveable { mutableStateOf("") }
    val attempt = request.attempt
    fun submit() {
        if (code.isBlank()) return
        val sent = code
        request.submit { client.mutation<RedeemResponse>("invites:redeemInviteCode", mapOf("code" to sent)).status }
    }
    ModalBottomSheet(
        onDismissRequest = {
            request.reset()
            close()
        },
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("redeem_sheet"),
    ) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(stringResource(R.string.friendInvite_redeemTitle), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(stringResource(R.string.friendInvite_redeemBody), style = MaterialTheme.typography.bodySmall)
            OutlinedTextField(
                value = code,
                onValueChange = { code = it },
                enabled = attempt != RedeemAttempt.Sending && !attempt.isApplied,
                singleLine = true,
                placeholder = { Text(stringResource(R.string.friendInvite_redeemPlaceholder)) },
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { submit() }),
                modifier = Modifier.fillMaxWidth().testTag("redeem_code"),
            )
            Button(
                onClick = { submit() },
                enabled = attempt.canSubmit && code.isNotBlank(),
                modifier = Modifier.fillMaxWidth().testTag("redeem_apply"),
            ) { Text(stringResource(R.string.friendInvite_redeemSubmit)) }
            attemptMessage(attempt)?.let {
                Text(stringResource(it), style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("redeem_result"))
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
private fun InviteSheet(client: ConvexClientWithAuth<String>, invite: InviteState, close: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var failed by remember { mutableStateOf(false) }
    fun create() {
        failed = false
        scope.launch {
            try {
                client.mutation<JsonElement?>("invites:createInviteCode")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failed = true
            }
        }
    }
    LaunchedEffect(Unit) { if (invite.code == null) create() }
    ModalBottomSheet(onDismissRequest = close, modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("invite_sheet")) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(stringResource(R.string.friendInvite_title), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(stringResource(R.string.friendInvite_body))
            InviteSlots(invite)
            Text(stringResource(R.string.friendInvite_alreadyPro), style = MaterialTheme.typography.bodySmall)
            val code = invite.code
            when {
                code != null -> {
                    Text(stringResource(R.string.friendInvite_codeLabel), style = MaterialTheme.typography.labelMedium)
                    Text(code, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("invite_code"))
                    val message = copy(R.string.friendInvite_shareMessage, "code" to code, "link" to FriendInvite.link(code))
                    Button(
                        onClick = { shareText(context, message) },
                        modifier = Modifier.fillMaxWidth().testTag("invite_share"),
                    ) { Text(stringResource(R.string.friendInvite_share)) }
                }
                failed -> {
                    Text(stringResource(R.string.friendInvite_loadFailed), color = MaterialTheme.colorScheme.error)
                    TextButton(onClick = { create() }) { Text(stringResource(R.string.common_retry)) }
                }
                else -> CircularProgressIndicator()
            }
        }
    }
}

@Composable
private fun InviteSlots(invite: InviteState) {
    val now by produceState(System.currentTimeMillis(), invite.claimsCountUntil) {
        while (true) {
            value = System.currentTimeMillis()
            delay(invite.millisUntilNextClaimLapses(value) ?: return@produceState)
        }
    }
    val claimed = invite.claimed(now)
    Column(Modifier.fillMaxWidth().testTag("invite_slots"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            copy(R.string.friendInvite_slotsSummary, "claimed" to "$claimed", "cap" to "${invite.yearlyCap}"),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
        )
        Text(stringResource(R.string.friendInvite_limit), style = MaterialTheme.typography.bodySmall)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            invite.slots(now).forEach { SlotTile(it, Modifier.weight(1f)) }
        }
        if (invite.pendingFriends > 0 && claimed < invite.yearlyCap) {
            Text(copy(R.plurals.friendInvite_waitingCount, invite.pendingFriends), style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun SlotTile(slot: InviteSlot, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    val (label, fill, ink) = when (slot) {
        InviteSlot.CLAIMED -> Triple(R.string.friendInvite_slotClaimed, colors.primaryContainer, colors.onPrimaryContainer)
        InviteSlot.WAITING -> Triple(R.string.friendInvite_slotWaiting, colors.surfaceVariant, colors.onSurfaceVariant)
        InviteSlot.OPEN -> Triple(R.string.friendInvite_slotOpen, Color.Transparent, colors.onSurfaceVariant)
    }
    Surface(
        color = fill,
        contentColor = ink,
        shape = MaterialTheme.shapes.medium,
        border = if (slot == InviteSlot.OPEN) BorderStroke(1.dp, colors.outline) else null,
        modifier = modifier.heightIn(min = 72.dp),
    ) {
        Column(Modifier.padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Text(stringResource(R.string.friendInvite_slotMonth), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
            Text(stringResource(label), style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center)
        }
    }
}

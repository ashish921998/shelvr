package app.shelvr.save.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.shelvr.kit.invite.FriendInvite
import app.shelvr.kit.invite.InviteState
import app.shelvr.kit.invite.RedeemOutcome
import app.shelvr.kit.invite.RedeemResponse
import app.shelvr.save.R
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.city.shareText
import app.shelvr.save.platform.copy
import dev.convex.android.ConvexClientWithAuth
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

@Serializable
private data class InviteCode(val code: String)

private fun outcomeMessage(outcome: RedeemOutcome?): Int = when (outcome) {
    RedeemOutcome.APPLIED -> R.string.friendInvite_applied
    RedeemOutcome.NOT_FOUND -> R.string.friendInvite_notFound
    RedeemOutcome.OWN_CODE -> R.string.friendInvite_ownCode
    RedeemOutcome.ALREADY_REDEEMED -> R.string.friendInvite_alreadyRedeemed
    RedeemOutcome.TOO_LATE -> R.string.friendInvite_tooLate
    RedeemOutcome.TRY_LATER -> R.string.friendInvite_tryLater
    RedeemOutcome.UNAVAILABLE, null -> R.string.friendInvite_unavailable
}

@Composable
internal fun FriendInviteRows(account: String) {
    val client = (LocalContext.current.applicationContext as ShelvrApplication).client
    val state by produceState<InviteState?>(null, account) {
        client.subscribe<InviteState?>("invites:getInvite").collect { value = it.getOrNull() }
    }
    val invite = state ?: return
    val scope = rememberCoroutineScope()
    var sheet by rememberSaveable { mutableStateOf(false) }
    var redeemMessage by remember { mutableStateOf<Int?>(null) }
    LinkRow(stringResource(R.string.friendInvite_row), "open_invite") { sheet = true }
    if (invite.canRedeem(System.currentTimeMillis())) {
        RedeemRow(client, scope, redeemMessage) { redeemMessage = it }
    } else {
        redeemMessage?.let { RedeemResult(it) }
    }
    if (sheet) InviteSheet(client, invite) { sheet = false }
}

@Composable
private fun RedeemRow(
    client: ConvexClientWithAuth<String>,
    scope: CoroutineScope,
    message: Int?,
    setMessage: (Int?) -> Unit,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    var code by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    LinkRow(stringResource(R.string.friendInvite_redeemRow), "open_redeem") { open = !open }
    if (!open) return
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(stringResource(R.string.friendInvite_redeemBody), style = MaterialTheme.typography.bodySmall)
        OutlinedTextField(
            value = code,
            onValueChange = { code = it },
            enabled = !busy,
            singleLine = true,
            placeholder = { Text(stringResource(R.string.friendInvite_redeemPlaceholder)) },
            modifier = Modifier.fillMaxWidth().testTag("redeem_code"),
        )
        Button(
            onClick = {
                busy = true
                setMessage(null)
                val entered = code.trim()
                scope.launch {
                    setMessage(
                        try {
                            outcomeMessage(RedeemOutcome.of(client.mutation<RedeemResponse>("invites:redeemInviteCode", mapOf("code" to entered)).status))
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (_: Exception) {
                            R.string.friendInvite_redeemFailed
                        },
                    )
                    busy = false
                }
            },
            enabled = !busy && code.isNotBlank(),
            modifier = Modifier.fillMaxWidth().testTag("redeem_apply"),
        ) { Text(stringResource(R.string.friendInvite_redeemSubmit)) }
        message?.let { RedeemResult(it) }
    }
}

@Composable
private fun RedeemResult(message: Int) {
    Text(stringResource(message), style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("redeem_result"))
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun InviteSheet(client: ConvexClientWithAuth<String>, invite: InviteState, close: () -> Unit) {
    val context = LocalContext.current
    var code by remember { mutableStateOf(invite.code) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(code, failed) {
        if (code != null || failed) return@LaunchedEffect
        try {
            code = client.mutation<InviteCode>("invites:createInviteCode").code
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = true
        }
    }
    ModalBottomSheet(onDismissRequest = close, modifier = Modifier.testTag("invite_sheet")) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(stringResource(R.string.friendInvite_title), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(stringResource(R.string.friendInvite_body))
            Text(stringResource(R.string.friendInvite_limit), style = MaterialTheme.typography.bodySmall)
            Text(stringResource(R.string.friendInvite_alreadyPro), style = MaterialTheme.typography.bodySmall)
            Text(stringResource(R.string.friendInvite_codeLabel), style = MaterialTheme.typography.labelMedium)
            code?.let { value ->
                Text(value, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("invite_code"))
                val message = copy(R.string.friendInvite_shareMessage, "code" to value, "link" to FriendInvite.link(value))
                Button(
                    onClick = { shareText(context, message) },
                    modifier = Modifier.fillMaxWidth().testTag("invite_share"),
                ) { Text(stringResource(R.string.friendInvite_share)) }
            }
            if (failed) {
                Text(stringResource(R.string.friendInvite_loadFailed), color = MaterialTheme.colorScheme.error)
                TextButton(onClick = { failed = false }) { Text(stringResource(R.string.common_retry)) }
            }
            if (invite.earned > 0) Text("${stringResource(R.string.friendInvite_earned)}: ${invite.earned}")
            if (invite.waiting > 0) Text("${stringResource(R.string.friendInvite_waiting)}: ${invite.waiting}")
        }
    }
}

package app.shelvr.save.city

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.shelvr.kit.city.TripShare
import app.shelvr.kit.pro.ProGate
import app.shelvr.kit.social.SocialCalls
import app.shelvr.save.R
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.platform.Analytics
import app.shelvr.save.pro.Pro
import app.shelvr.save.pro.ProGateHost
import app.shelvr.save.pro.activityPro
import app.shelvr.save.pro.saveFailure
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

internal class TripSharing : ViewModel() {
    val gate = ProGate("trip_share", viewModelScope, Pro.funnel, Pro::capture) { it.saveFailure() }
    var ready by mutableStateOf<String?>(null)
    var revoking by mutableStateOf(false)
        private set
    var revokeFailed by mutableStateOf(false)
        private set
    var revoked by mutableStateOf<String?>(null)
        private set

    fun create(backend: CityBackend, id: String, deployment: java.net.URI) = gate.run({
        val url = TripShare.url(deployment, backend.mutate<String>(TripShare.create(id))) ?: error("No share link for this deployment")
        Analytics.capture("trip_shared")
        ready = url
    })

    fun invite(backend: CityBackend, id: String, deployment: java.net.URI, existing: String?) {
        val url = existing?.let { TripShare.url(deployment, it) }
        if (url != null) ready = url else create(backend, id, deployment)
    }

    fun revoke(backend: CityBackend, id: String, token: String) {
        if (revoking) return
        revoking = true
        revokeFailed = false
        viewModelScope.launch {
            try {
                backend.perform(SocialCalls.revokeShare(id, token))
                revoked = token
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                revokeFailed = true
            } finally {
                revoking = false
            }
        }
    }
}

@Composable
internal fun TripShareHost(sharing: TripSharing) {
    val context = LocalContext.current
    LaunchedEffect(sharing.ready) {
        sharing.ready?.let { url ->
            sharing.ready = null
            shareText(context, url)
        }
    }
    ProGateHost(sharing.gate, activityPro())
}

@Composable
internal fun TripShareSection(id: String, state: Loaded<String?>, sharing: TripSharing, retry: () -> Unit) {
    val backend = rememberCityBackend()
    val context = LocalContext.current
    val deployment = remember(context) { (context.applicationContext as ShelvrApplication).backend.environment.convexUrl }
    val busy by sharing.gate.busy.collectAsStateWithLifecycle()
    var confirming by rememberSaveable { mutableStateOf<String?>(null) }
    if (state != Loaded.Loading) Column(Modifier.fillMaxWidth().padding(top = 20.dp).testTag("trip_share"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            stringResource(R.string.tripShare_title),
            style = MaterialTheme.typography.titleLarge,
            fontFamily = FontFamily.Serif,
            modifier = Modifier.padding(start = 4.dp),
        )
        val token = state.value?.takeIf { it != sharing.revoked }
        when {
            state is Loaded.Failed -> {
                Text(stringResource(R.string.errors_tryAgain), Modifier.padding(horizontal = 4.dp))
                TextButton(onClick = retry) { Text(stringResource(R.string.common_retry)) }
            }
            token != null -> {
                Text(stringResource(R.string.tripShare_active), Modifier.padding(horizontal = 4.dp))
                TripShare.url(deployment, token)?.let { url ->
                    TextButton(
                        enabled = !sharing.revoking,
                        onClick = { shareText(context, url) },
                        modifier = Modifier.testTag("trip_share_send"),
                    ) {
                        Icon(Icons.Filled.Share, null)
                        Text(stringResource(R.string.common_share), Modifier.padding(start = 6.dp))
                    }
                }
                TextButton(
                    enabled = !sharing.revoking,
                    onClick = { confirming = token },
                    modifier = Modifier.testTag("trip_share_revoke"),
                ) {
                    Text(stringResource(R.string.tripShare_revoke), color = MaterialTheme.colorScheme.error)
                }
                if (sharing.revokeFailed) Text(stringResource(R.string.errors_tryAgain), color = MaterialTheme.colorScheme.error)
            }
            else -> {
                Text(stringResource(R.string.tripShare_create), Modifier.padding(horizontal = 4.dp))
                TextButton(
                    enabled = !busy,
                    modifier = Modifier.testTag("trip_share_create"),
                    onClick = { sharing.create(backend, id, deployment) },
                ) {
                    Icon(Icons.Filled.Share, null)
                    Text(stringResource(R.string.common_share), Modifier.padding(start = 6.dp))
                }
            }
        }
    }
    confirming?.let { token ->
        AlertDialog(
            onDismissRequest = { confirming = null },
            title = { Text(stringResource(R.string.tripShare_revoke)) },
            text = { Text(stringResource(R.string.tripShare_revokeBody)) },
            confirmButton = {
                TextButton(onClick = {
                    confirming = null
                    sharing.revoke(backend, id, token)
                }) { Text(stringResource(R.string.tripShare_revoke), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirming = null }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
}

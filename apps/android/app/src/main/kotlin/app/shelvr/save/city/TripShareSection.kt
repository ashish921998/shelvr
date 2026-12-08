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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.shelvr.kit.city.TripShare
import app.shelvr.kit.social.SocialCalls
import app.shelvr.save.R
import app.shelvr.save.ShelvrApplication
import app.shelvr.save.platform.Analytics
import app.shelvr.save.pro.ProGateHost
import app.shelvr.save.pro.activityPro
import app.shelvr.save.pro.rememberProGate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
fun TripShareSection(id: String) {
    val backend = rememberCityBackend()
    val context = LocalContext.current
    val deployment = remember(context) { (context.applicationContext as ShelvrApplication).backend.environment.convexUrl }
    var attempt by remember { mutableIntStateOf(0) }
    val loaded by backend.collect<String?>(SocialCalls.shareToken(id), id to attempt)
    val gate = rememberProGate("trip_share")
    val busy by gate.busy.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var revoking by remember { mutableStateOf<String?>(null) }
    var revokeFailed by remember { mutableStateOf(false) }
    val state = loaded
    if (state != Loaded.Loading) Column(Modifier.fillMaxWidth().padding(top = 20.dp).testTag("trip_share"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            stringResource(R.string.tripShare_title),
            style = MaterialTheme.typography.titleLarge,
            fontFamily = FontFamily.Serif,
            modifier = Modifier.padding(start = 4.dp),
        )
        val token = state.value
        when {
            state is Loaded.Failed -> {
                Text(stringResource(R.string.errors_tryAgain), Modifier.padding(horizontal = 4.dp))
                TextButton(onClick = { attempt++ }) { Text(stringResource(R.string.common_retry)) }
            }
            token != null -> {
                Text(stringResource(R.string.tripShare_active), Modifier.padding(horizontal = 4.dp))
                TripShare.url(deployment, token)?.let { url ->
                    TextButton(onClick = { shareText(context, url) }, modifier = Modifier.testTag("trip_share_send")) {
                        Icon(Icons.Filled.Share, null)
                        Text(stringResource(R.string.common_share), Modifier.padding(start = 6.dp))
                    }
                }
                TextButton(onClick = { revoking = token }, modifier = Modifier.testTag("trip_share_revoke")) {
                    Text(stringResource(R.string.tripShare_revoke), color = MaterialTheme.colorScheme.error)
                }
                if (revokeFailed) Text(stringResource(R.string.errors_tryAgain), color = MaterialTheme.colorScheme.error)
            }
            else -> {
                Text(stringResource(R.string.tripShare_create), Modifier.padding(horizontal = 4.dp))
                TextButton(
                    enabled = !busy,
                    modifier = Modifier.testTag("trip_share_create"),
                    onClick = {
                        gate.run({
                            val url = TripShare.url(deployment, backend.mutate<String>(TripShare.create(id)))
                                ?: error("No share link for this deployment")
                            Analytics.capture("trip_shared")
                            shareText(context, url)
                        })
                    },
                ) {
                    Icon(Icons.Filled.Share, null)
                    Text(stringResource(R.string.common_share), Modifier.padding(start = 6.dp))
                }
            }
        }
    }
    revoking?.let { token ->
        AlertDialog(
            onDismissRequest = { revoking = null },
            title = { Text(stringResource(R.string.tripShare_revoke)) },
            text = { Text(stringResource(R.string.tripShare_revokeBody)) },
            confirmButton = {
                TextButton(onClick = {
                    revoking = null
                    revokeFailed = false
                    scope.launch {
                        try {
                            backend.perform(SocialCalls.revokeShare(id, token))
                        } catch (error: CancellationException) {
                            throw error
                        } catch (_: Exception) {
                            revokeFailed = true
                        }
                    }
                }) { Text(stringResource(R.string.tripShare_revoke), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { revoking = null }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
    ProGateHost(gate, activityPro())
}

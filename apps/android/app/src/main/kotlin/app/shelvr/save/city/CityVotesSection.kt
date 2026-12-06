package app.shelvr.save.city

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.shelvr.kit.city.CityCalls
import app.shelvr.kit.city.CityPlace
import app.shelvr.kit.city.CityVotes
import app.shelvr.kit.city.PlanFailure
import app.shelvr.save.BuildConfig
import app.shelvr.save.R
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val PLAN_SHARE_TTL_MS = 7L * 24 * 60 * 60 * 1000

@Composable
fun CityVotesSection(city: String, pins: List<CityPlace>) {
    val backend = rememberCityBackend()
    var attempt by remember { mutableIntStateOf(0) }
    val votes by backend.collect<CityVotes?>(CityCalls.cityVotes(city), city to attempt)
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(60_000)
            now = System.currentTimeMillis()
        }
    }
    var asking by remember { mutableStateOf(false) }
    SectionCard(Modifier.testTag("city_votes")) {
        when (val loaded = votes) {
            is Loaded.Failed -> RetryBox({ attempt++ })
            Loaded.Loading -> Loading()
            is Loaded.Ready -> {
                val link = loaded.value
                link?.let { VoteTally(it, it.isOpen(now)) }
                FilledTonalButton(
                    onClick = { asking = true },
                    enabled = loaded is Loaded.Ready && pins.isNotEmpty(),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).testTag("plan_ask"),
                ) {
                    Icon(Icons.AutoMirrored.Filled.Send, null, Modifier.size(18.dp))
                    Spacer(Modifier.size(8.dp))
                    Text(stringResource(R.string.plan_ask))
                }
            }
        }
    }
    if (asking) {
        AskSheet(city, pins, votes.value?.takeIf { it.isOpen(System.currentTimeMillis()) }) { asking = false }
    }
}

@Composable
private fun VoteTally(votes: CityVotes, open: Boolean) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    if (open && votes.voters == 0) {
        Text(stringResource(R.string.plan_no_votes_yet), color = muted, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
    }
    if (!open && votes.voters > 0) {
        Text(
            pluralStringResource(R.plurals.plan_voting_closed, votes.voters, votes.voters),
            color = muted,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
        )
    }
    if (votes.voters > 0) {
        votes.places.forEach { place ->
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(place.name, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                Icon(Icons.Filled.Check, stringResource(R.string.plan_picks, place.picks), tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(18.dp))
                Text("${place.picks}", modifier = Modifier.padding(start = 4.dp, end = 12.dp))
                Icon(Icons.Filled.Clear, stringResource(R.string.plan_passes, place.passes), tint = muted, modifier = Modifier.size(18.dp))
                Text("${place.passes}", modifier = Modifier.padding(start = 4.dp))
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AskSheet(city: String, pins: List<CityPlace>, open: CityVotes?, dismiss: () -> Unit) {
    val backend = rememberCityBackend()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var selection by remember { mutableStateOf(CityVotes.initialSelection(open, pins).toSet()) }
    var share by remember { mutableStateOf<String?>(null) }
    var shareExpires by remember { mutableStateOf<Double?>(null) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    val failed = stringResource(R.string.plan_ask_failed)
    val proRequired = stringResource(R.string.city_pro_required)
    val chosen = pins.filter { it in selection }
    val sheet = rememberBottomSheetState(SheetValue.Hidden, setOf(SheetValue.Hidden, SheetValue.Expanded), { !busy })
    ModalBottomSheet(onDismissRequest = { if (!busy) dismiss() }, sheetState = sheet) {
        Column(Modifier.navigationBarsPadding().testTag("ask_sheet")) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.plan_ask), style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                TextButton(onClick = dismiss, enabled = !busy) { Text(stringResource(R.string.city_done)) }
            }
            Text(
                stringResource(R.string.plan_ask_body, CityVotes.ASK_LIMIT),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
            )
            LazyColumn(Modifier.weight(1f, fill = false)) {
                items(pins, key = { listOf(it.itemId, it.name, it.lat, it.lng).joinToString("\n") }) { pin ->
                    val on = pin in selection
                    val allowed = on || selection.size < CityVotes.ASK_LIMIT
                    ListItem(
                        leadingContent = { Checkbox(checked = on, onCheckedChange = null, enabled = allowed && !busy) },
                        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
                        modifier = Modifier.toggleable(on, enabled = allowed && !busy, role = Role.Checkbox) { next ->
                            selection = if (next) selection + pin else selection - pin
                            share = null
                            message = null
                        },
                    ) { Text(pin.name) }
                }
            }
            if (open != null && !open.sameSelection(chosen, pins)) {
                Text(
                    stringResource(R.string.plan_new_link_hint),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
                )
            }
            message?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp)) }
            Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val link = share
                if (link != null) {
                    PrimaryButton(
                        stringResource(R.string.plan_share_link),
                        {
                            if (shareExpires?.let { it <= System.currentTimeMillis() } == true) {
                                share = null
                            } else {
                                shareText(context, link)
                            }
                        },
                        Modifier.testTag("plan_share_link"),
                    )
                } else {
                    PrimaryButton(
                        stringResource(R.string.plan_ask_send),
                        {
                            busy = true
                            message = null
                            val owner = backend.userId
                            scope.launch {
                                try {
                                    val started = System.currentTimeMillis()
                                    val reused = open?.takeIf { it.isOpen(started) && it.sameSelection(chosen, pins) }
                                    val token = if (reused != null) {
                                        reused.token
                                    } else {
                                        val space = backend.mutate<String>(CityCalls.ensureCitySpace(city))
                                        backend.mutate<String>(CityCalls.createPlanShare(city, space, chosen))
                                    }
                                    if (backend.userId == owner) {
                                        share = PlanFailure.voteUrl(token, BuildConfig.SHELVR_WEB_URL)
                                        shareExpires = reused?.expiresAt ?: (started + PLAN_SHARE_TTL_MS).toDouble()
                                    }
                                } catch (error: CancellationException) {
                                    throw error
                                } catch (error: Exception) {
                                    if (backend.userId == owner) message = if (error.isProRequired()) proRequired else failed
                                } finally {
                                    busy = false
                                }
                            }
                        },
                        Modifier.testTag("plan_ask_send"),
                        enabled = chosen.isNotEmpty() && !busy,
                    )
                }
            }
        }
    }
}

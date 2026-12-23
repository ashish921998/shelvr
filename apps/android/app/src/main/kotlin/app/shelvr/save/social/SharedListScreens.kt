package app.shelvr.save.social

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.shelvr.kit.passport.PassportSection
import app.shelvr.kit.social.CreatedList
import app.shelvr.kit.social.ListInvite
import app.shelvr.kit.social.SharedListDetail
import app.shelvr.kit.social.SharedListSummary
import app.shelvr.kit.social.SocialCalls
import app.shelvr.save.BuildConfig
import app.shelvr.save.R
import app.shelvr.save.chipCheck
import app.shelvr.save.city.CityScaffold
import app.shelvr.save.city.EmptyState
import app.shelvr.save.city.Loaded
import app.shelvr.save.city.Loading
import app.shelvr.save.city.PrimaryButton
import app.shelvr.save.city.RetryBox
import app.shelvr.save.city.collect
import app.shelvr.save.city.mutate
import app.shelvr.save.city.perform
import app.shelvr.save.city.rememberCityBackend
import app.shelvr.save.city.shareText
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.copy
import app.shelvr.save.pro.ProGateHost
import app.shelvr.save.pro.activityPro
import app.shelvr.save.pro.rememberProGate
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

private val detached = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

object MemberNamePrompts {
    private var asked: String? = null

    fun claim(account: String?): Boolean {
        if (account == null || asked == account) return false
        asked = account
        return true
    }
}

@Composable
fun SharedListsScreen(collections: Boolean, open: (String) -> Unit, back: () -> Unit) {
    val backend = rememberCityBackend()
    var retry by remember { mutableStateOf(0) }
    val lists by backend.collect<List<SharedListSummary>>(SocialCalls.lists(), retry)
    val title = stringResource(if (collections) R.string.homePlaces_collections else R.string.sharedLists_title)
    CityScaffold(title, back, actions = {
        IconButton(onClick = { open("/new-shared-list") }, modifier = Modifier.testTag("shared_lists_new")) {
            Icon(Icons.Filled.Add, stringResource(if (collections) R.string.homePlaces_newCollection else R.string.sharedLists_newList))
        }
    }) { padding ->
        when (val state = lists) {
            Loaded.Loading -> Loading(Modifier.padding(padding))
            is Loaded.Failed -> RetryBox({ retry++ }, Modifier.padding(padding))
            is Loaded.Ready -> if (state.value.isEmpty()) {
                EmptyState(Icons.Filled.Person, stringResource(R.string.sharedLists_title), stringResource(R.string.sharedLists_hint), Modifier.padding(padding))
            } else {
                LazyColumn(Modifier.fillMaxSize().testTag("shared_lists"), contentPadding = padding) {
                    items(state.value, key = { it.id }) { row ->
                        ListItem(
                            headlineContent = { Text(row.name, fontWeight = FontWeight.SemiBold) },
                            supportingContent = { Text(row.cities.joinToString(" · ")) },
                            trailingContent = { if (row.newCount > 0) Badge { Text(row.newCount.toString()) } },
                            colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                            modifier = Modifier.clickable { open(SocialRoute.list(row.id)) }.testTag("shared_list_row"),
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun JoinListScreen(token: String, back: () -> Unit, joined: (String) -> Unit, signIn: (() -> Unit)? = null) {
    val backend = rememberCityBackend()
    val scope = rememberCoroutineScope()
    var retry by remember { mutableStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var expired by remember { mutableStateOf(false) }
    val invite by backend.collect<ListInvite?>(SocialCalls.invite(token), token to retry)
    CityScaffold(stringResource(R.string.sharedLists_invite), back) { padding ->
        when (val state = invite) {
            Loaded.Loading -> Loading(Modifier.padding(padding))
            is Loaded.Failed -> RetryBox({ retry++ }, Modifier.padding(padding))
            is Loaded.Ready -> {
                val row = state.value
                if (row == null || expired) {
                    EmptyState(Icons.Filled.Share, stringResource(R.string.sharedLists_deadTitle), stringResource(R.string.sharedLists_deadBody), Modifier.padding(padding).testTag("list_invite_dead"))
                } else {
                    LazyColumn(Modifier.fillMaxSize().testTag("list_invite"), contentPadding = padding) {
                        item {
                            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(
                                    row.inviterName?.let { copy(R.string.sharedLists_joinTitle, "name" to it) } ?: copy(R.string.sharedLists_joinTitleNoName),
                                    style = MaterialTheme.typography.labelLarge,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Text(row.name, style = MaterialTheme.typography.headlineMedium)
                                Text(row.cities.joinToString(" · "))
                                row.placeNames.forEach { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                            }
                        }
                        item {
                            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                PrimaryButton(stringResource(R.string.sharedLists_join), enabled = !busy, modifier = Modifier.testTag("list_join"), onClick = {
                                    Analytics.capture("shared_list_join_tapped", mapOf("signed_in" to (signIn == null)))
                                    if (signIn != null) {
                                        signIn()
                                        return@PrimaryButton
                                    }
                                    busy = true
                                    scope.launch {
                                        try {
                                            val id = backend.mutate<String?>(SocialCalls.join(token))
                                            Analytics.capture("shared_list_joined", mapOf("joined" to (id != null)))
                                            if (id != null) joined(SocialRoute.list(id, joined = true)) else expired = true
                                        } catch (error: Exception) {
                                            if (error is kotlinx.coroutines.CancellationException) throw error
                                            failed = true
                                        } finally {
                                            busy = false
                                        }
                                    }
                                })
                                Text(stringResource(R.string.sharedLists_joinFree), style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
        }
    }
    if (failed) Notice(stringResource(R.string.sharedLists_joinFailed)) { failed = false }
}

@Composable
fun SharedListScreen(id: String, joined: Boolean, open: (String) -> Unit, back: () -> Unit, leave: () -> Unit) {
    val backend = rememberCityBackend()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val leaveBody = stringResource(R.string.sharedLists_leaveBody)
    val leaveLabel = stringResource(R.string.sharedLists_leave)
    val gate = rememberProGate("shared_list")
    var retry by remember { mutableStateOf(0) }
    var chosen by rememberSaveable(id) { mutableStateOf<String?>(null) }
    var writing by remember { mutableStateOf(setOf<String>()) }
    var failed by remember { mutableStateOf(false) }
    var removal by remember { mutableStateOf<Removal?>(null) }
    var askingName by remember { mutableStateOf(false) }
    var reported by rememberSaveable(id) { mutableStateOf(false) }
    val presented = remember(id) { mutableSetOf<String>() }
    val detail by backend.collect<SharedListDetail?>(SocialCalls.list(id), id to retry)
    LaunchedEffect(id, joined) {
        if (!joined) return@LaunchedEffect
        val name = runCatching { backend.collectFirst<String?>(SocialCalls.firstName()) }.getOrElse { return@LaunchedEffect }
        if (name == null && MemberNamePrompts.claim(backend.userId)) askingName = true
    }
    val current = detail.let { (it as? Loaded.Ready)?.value }
    val latest by rememberUpdatedState(current)
    DisposableEffect(id) {
        onDispose {
            val row = latest ?: return@onDispose
            val fresh = row.places.filter { it.isNew }.map { it.id }.toSet()
            if (fresh.isNotEmpty() && presented.containsAll(fresh) && backend.userId != null) {
                detached.launch { runCatching { backend.perform(SocialCalls.seen(row.id)) } }
            }
        }
    }
    CityScaffold(current?.name ?: stringResource(R.string.sharedLists_title), back) { padding ->
        when (val state = detail) {
            Loaded.Loading -> Loading(Modifier.padding(padding))
            is Loaded.Failed -> RetryBox({ retry++ }, Modifier.padding(padding))
            is Loaded.Ready -> {
                val row = state.value
                if (row == null) {
                    EmptyState(Icons.Filled.Person, stringResource(R.string.sharedLists_goneTitle), stringResource(R.string.sharedLists_goneBody), Modifier.padding(padding))
                    return@CityScaffold
                }
                val city = row.selectedCity(chosen)
                val places = row.places(city)
                LaunchedEffect(city) { if (chosen == null) chosen = city }
                LaunchedEffect(row.id) {
                    if (!reported) {
                        reported = true
                        Analytics.capture(
                            "shared_list_opened",
                            mapOf("places" to row.places.size, "members" to row.members.size, "fresh" to row.places.count { it.isNew }),
                        )
                    }
                }
                ListBody(
                    row, city, places, padding, writing,
                    choose = { chosen = it },
                    shown = { presented += it },
                    open = open,
                    invite = {
                        val link = row.inviteUrl(SocialRoute.preview)
                        shareText(context, link)
                    },
                    went = { place ->
                        if (place.id !in writing) {
                            writing = writing + place.id
                            scope.launch {
                                try {
                                    backend.perform(SocialCalls.went(place.id, !place.went))
                                } catch (error: Exception) {
                                    if (error is kotlinx.coroutines.CancellationException) throw error
                                    failed = true
                                } finally {
                                    writing = writing - place.id
                                }
                            }
                        }
                    },
                    remove = { removal = it },
                    leave = {
                        removal = Removal(
                            context.copy(R.string.sharedLists_leaveTitle, "name" to row.name),
                            leaveBody,
                            leaveLabel,
                        ) {
                            backend.perform(SocialCalls.leave(row.id))
                            Analytics.capture("shared_list_left", mapOf("owner" to row.isOwner))
                            leave()
                        }
                    },
                )
            }
        }
    }
    removal?.let { action ->
        AlertDialog(
            onDismissRequest = { removal = null },
            title = { Text(action.title) },
            text = { Text(action.message) },
            confirmButton = {
                TextButton(onClick = {
                    removal = null
                    gate.run({ action.apply() }, allowPurchase = false)
                }, modifier = Modifier.testTag("confirm_removal")) { Text(action.confirm, color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { removal = null }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
    if (failed) Notice(stringResource(R.string.sharedLists_failed)) { failed = false }
    if (askingName) MemberNamePrompt("joined") { askingName = false }
    ProGateHost(gate, activityPro())
}

class Removal(val title: String, val message: String, val confirm: String, val apply: suspend () -> Unit)

@Composable
private fun ListBody(
    row: SharedListDetail,
    city: String,
    places: List<SharedListDetail.Place>,
    padding: PaddingValues,
    writing: Set<String>,
    choose: (String) -> Unit,
    shown: (String) -> Unit,
    open: (String) -> Unit,
    invite: () -> Unit,
    went: (SharedListDetail.Place) -> Unit,
    remove: (Removal) -> Unit,
    leave: () -> Unit,
) {
    val context = LocalContext.current
    val you = stringResource(R.string.sharedLists_you)
    val someone = stringResource(R.string.sharedLists_someone)
    val removeMemberBody = stringResource(R.string.sharedLists_removeMemberBody)
    val removeMemberLabel = stringResource(R.string.sharedLists_removeMember)
    val removeFromList = stringResource(R.string.sharedLists_removeFromList)
    val density = LocalDensity.current
    val viewport = remember { mutableStateOf(Rect.Zero) }
    val headlines = remember { mutableMapOf<String, Rect>() }
    val check = { id: String, headline: Rect -> if (headlineInside(headline, viewport.value)) shown(id) }
    LazyColumn(
        Modifier.fillMaxSize().onGloballyPositioned { coordinates ->
            val bounds = coordinates.boundsInWindow()
            val top = with(density) { padding.calculateTopPadding().toPx() }
            val bottom = with(density) { padding.calculateBottomPadding().toPx() }
            viewport.value = Rect(bounds.left, bounds.top + top, bounds.right, bounds.bottom - bottom)
            headlines.forEach { (id, headline) -> check(id, headline) }
        }.testTag("shared_list"),
        contentPadding = padding,
    ) {
        item(key = "invite") {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                OutlinedButton(onClick = invite, modifier = Modifier.testTag("list_invite_share")) {
                    Icon(Icons.Filled.Share, null)
                    Text(stringResource(R.string.sharedLists_invite), Modifier.padding(start = 8.dp))
                }
                if (BuildConfig.DEBUG) {
                    Text(row.inviteUrl(SocialRoute.preview), style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("list_invite_link"))
                }
                Text(stringResource(R.string.sharedLists_inviteHint), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        items(row.members, key = { "member-" + it.userId }) { member ->
            val name = if (member.isYou) you else member.firstName ?: someone
            ListItem(
                headlineContent = { Text(name) },
                trailingContent = {
                    if (row.isOwner && !member.isYou) {
                        IconButton(onClick = {
                            remove(
                                Removal(
                                    context.copy(R.string.sharedLists_removeMemberTitle, "name" to name),
                                    removeMemberBody,
                                    removeMemberLabel,
                                ) { cityBackendFor(context).perform(SocialCalls.removeMember(member.userId, row.id)) },
                            )
                        }) { Icon(Icons.Filled.Close, stringResource(R.string.sharedLists_removeMember)) }
                    }
                },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                modifier = Modifier.testTag("list_member"),
            )
        }
        if (row.cities.size > 1) {
            item(key = "cities") {
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.cities.forEach { name ->
                        androidx.compose.material3.FilterChip(selected = name == city, onClick = { choose(name) }, label = { Text(name) }, leadingIcon = chipCheck(name == city))
                    }
                }
            }
        }
        if (places.isNotEmpty()) {
            item(key = "plans") {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { open(SharedListDetail.planLink(false, city, row.id)) }, Modifier.fillMaxWidth()) {
                        Text(stringResource(R.string.homePlaces_planDate))
                    }
                    if (places.any { !it.wentForPlanning }) {
                        OutlinedButton(onClick = { open(SharedListDetail.planLink(true, city, row.id)) }, Modifier.fillMaxWidth()) {
                            Text(stringResource(R.string.homePlaces_planTrip))
                        }
                    }
                }
            }
        }
        val trips = row.trips.orEmpty()
        if (trips.isNotEmpty()) {
            item(key = "trips-title") { Heading(stringResource(R.string.sharedLists_trips)) }
            items(trips, key = { "trip-" + it.id }) { trip ->
                ListItem(
                    headlineContent = { Text(trip.name ?: copy(R.string.tripPlanner_tripTitle, "city" to trip.city)) },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                    modifier = Modifier.clickable { open("/trip-plan/" + android.net.Uri.encode(trip.id)) },
                )
            }
        }
        item(key = "places-title") { Heading(stringResource(R.string.sharedLists_onList)) }
        item(key = "add") {
            TextButton(
                onClick = { open("/add-list-place?listId=${android.net.Uri.encode(row.id)}&city=${android.net.Uri.encode(city)}") },
                modifier = Modifier.padding(horizontal = 8.dp).testTag("list_add_place"),
            ) {
                Icon(Icons.Filled.Add, null)
                Text(stringResource(R.string.tripPlanner_addPlace), Modifier.padding(start = 8.dp))
            }
        }
        if (places.isEmpty()) {
            item(key = "empty") {
                Text(stringResource(R.string.sharedLists_emptyBody), Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        items(places, key = { "place-" + it.id }) { place ->
            if (place.isNew) DisposableEffect(place.id) { onDispose { headlines.remove(place.id) } }
            PlaceRow(
                place,
                place.id in writing,
                went = { went(place) },
                headline = { bounds ->
                    if (place.isNew) {
                        headlines[place.id] = bounds
                        check(place.id, bounds)
                    }
                },
            ) {
                remove(
                    Removal(place.name, removeFromList, removeFromList) {
                        cityBackendFor(context).perform(SocialCalls.removePlace(place.id))
                    },
                )
            }
        }
        item(key = "leave") {
            Column {
                HorizontalDivider(Modifier.padding(vertical = 8.dp))
                TextButton(onClick = leave, modifier = Modifier.padding(horizontal = 8.dp).testTag("list_leave")) {
                    Text(stringResource(R.string.sharedLists_leave), color = MaterialTheme.colorScheme.error)
                }
            }
        }
    }
}

@Composable
private fun PlaceRow(place: SharedListDetail.Place, busy: Boolean, went: () -> Unit, headline: (Rect) -> Unit, remove: () -> Unit) {
    val someone = stringResource(R.string.sharedLists_someone)
    val visitors = place.wentBy?.takeIf { it.isNotEmpty() }?.map {
        if (it.isYou) stringResource(R.string.sharedLists_wentYou) else copy(R.string.sharedLists_wentOne, "name" to (it.firstName ?: someone))
    }?.joinToString(" · ") ?: if (place.visitedAt != null) stringResource(R.string.plan_weWent) else null
    ListItem(
        headlineContent = {
            Text(place.name, Modifier.onGloballyPositioned { headline(Rect(it.positionInWindow(), it.size.toSize())) })
        },
        supportingContent = {
            Column {
                Text(place.city, style = MaterialTheme.typography.bodySmall)
                visitors?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                if (place.isNew) {
                    Text(
                        copy(R.string.sharedLists_newFrom, "name" to (place.addedByName ?: someone)),
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }
        },
        trailingContent = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = went, enabled = !busy) {
                    Icon(
                        if (place.went) Icons.Filled.CheckCircle else Icons.Outlined.CheckCircle,
                        copy(R.string.passport_stampPlaceLabel, "name" to place.name),
                        tint = if (place.went) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
                    )
                }
                IconButton(onClick = remove) { Icon(Icons.Filled.Delete, stringResource(R.string.sharedLists_removeFromList)) }
            }
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.testTag("list_place"),
    )
}

@Composable
private fun Heading(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 4.dp))
}

@Composable
fun CreateListScreen(back: () -> Unit, created: (String) -> Unit) {
    val backend = rememberCityBackend()
    val gate = rememberProGate("shared_list")
    val busy by gate.busy.collectAsStateWithLifecycle()
    var name by rememberSaveable { mutableStateOf("") }
    var cities by rememberSaveable { mutableStateOf("") }
    var askName by remember { mutableStateOf<Boolean?>(null) }
    var asking by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        askName = runCatching { backend.collectFirst<String?>(SocialCalls.firstName()) == null }.getOrDefault(false)
    }
    val options = SocialCalls.cityNames(cities)
    val create = {
        val title = name.trim()
        val account = backend.userId
        gate.run({
            val list = backend.mutate<CreatedList>(SocialCalls.create(title, options))
            if (account == backend.userId) Analytics.capture("shared_list_created", mapOf("cities" to options.size))
            created(list.listId)
        })
    }
    CityScaffold(stringResource(R.string.sharedLists_newTitle), back) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                label = { Text(stringResource(R.string.sharedLists_nameLabel)) },
                placeholder = { Text(stringResource(R.string.sharedLists_namePlaceholder)) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().testTag("list_name"),
            )
            OutlinedTextField(
                value = cities,
                onValueChange = { cities = it },
                label = { Text(stringResource(R.string.sharedLists_startWith)) },
                placeholder = { Text(stringResource(R.string.sharedLists_cityPlaceholder)) },
                supportingText = { Text(stringResource(R.string.sharedLists_startWithHint)) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().testTag("list_cities"),
            )
            PrimaryButton(
                stringResource(R.string.sharedLists_start),
                enabled = !busy && askName != null && SocialCalls.canCreate(name, options),
                modifier = Modifier.testTag("list_create"),
                onClick = { if (askName == true && MemberNamePrompts.claim(backend.userId)) asking = true else create() },
            )
        }
    }
    if (asking) MemberNamePrompt("create") { asking = false; create() }
    ProGateHost(gate, activityPro())
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun MemberNamePrompt(kind: String, done: () -> Unit) {
    val backend = rememberCityBackend()
    val scope = rememberCoroutineScope()
    var name by rememberSaveable { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val clean = name.trim()
    AlertDialog(
        onDismissRequest = {},
        modifier = Modifier.semantics { testTagsAsResourceId = true },
        title = { Text(stringResource(R.string.sharedLists_nameTitle)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(if (kind == "create") R.string.sharedLists_nameBodyCreate else R.string.sharedLists_nameBodyJoinNoName))
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text(stringResource(R.string.sharedLists_yourName)) },
                    singleLine = true,
                    modifier = Modifier.testTag("member_name"),
                )
                if (failed) Text(stringResource(R.string.sharedLists_nameFailed), color = MaterialTheme.colorScheme.error)
            }
        },
        confirmButton = {
            TextButton(enabled = !saving && clean.isNotEmpty() && name.length <= 80, onClick = {
                saving = true
                scope.launch {
                    try {
                        backend.mutate<String>(app.shelvr.kit.city.ConvexCall("users:setMyName", mapOf("name" to clean)))
                        Analytics.capture("shared_list_name_prompt", mapOf("kind" to kind, "outcome" to "named"))
                        done()
                    } catch (error: Exception) {
                        if (error is kotlinx.coroutines.CancellationException) throw error
                        failed = true
                    } finally {
                        saving = false
                    }
                }
            }, modifier = Modifier.testTag("member_name_save")) { Text(stringResource(R.string.common_save)) }
        },
        dismissButton = {
            TextButton(enabled = !saving, onClick = {
                Analytics.capture("shared_list_name_prompt", mapOf("kind" to kind, "outcome" to "skipped"))
                done()
            }, modifier = Modifier.testTag("member_name_skip")) { Text(stringResource(R.string.sharedLists_nameSkip)) }
        },
    )
}

@Composable
fun Notice(title: String, close: () -> Unit) {
    AlertDialog(
        onDismissRequest = close,
        title = { Text(title) },
        confirmButton = { TextButton(onClick = close) { Text(stringResource(R.string.common_close)) } },
    )
}

suspend inline fun <reified T> app.shelvr.save.city.CityBackend.collectFirst(call: app.shelvr.kit.city.ConvexCall): T =
    client.subscribe<T>(call.name, call.args).first().getOrThrow()

private fun cityBackendFor(context: android.content.Context) = app.shelvr.save.city.cityBackend(context)

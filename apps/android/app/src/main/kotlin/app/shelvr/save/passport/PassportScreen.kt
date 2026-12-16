package app.shelvr.save.passport

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.shelvr.kit.passport.BadgeStamp
import app.shelvr.kit.passport.BookletPage
import app.shelvr.kit.passport.PassportBadge
import app.shelvr.kit.passport.PassportCalls
import app.shelvr.kit.passport.PassportCityStamp
import app.shelvr.kit.passport.PassportCompletion
import app.shelvr.kit.passport.PassportEntitlement
import app.shelvr.kit.passport.PassportPages
import app.shelvr.kit.passport.PassportSection
import app.shelvr.kit.passport.PassportStamp
import app.shelvr.kit.passport.StampCity
import app.shelvr.save.R
import app.shelvr.save.city.CityBackend
import app.shelvr.save.city.CityScaffold
import app.shelvr.save.city.EmptyState
import app.shelvr.save.city.Loaded
import app.shelvr.save.city.Loading
import app.shelvr.save.city.RetryBox
import app.shelvr.save.city.collect
import app.shelvr.save.city.perform
import app.shelvr.save.city.cityBackend
import app.shelvr.save.city.rememberCityBackend
import app.shelvr.save.city.shareText
import app.shelvr.save.city.value
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.copy
import app.shelvr.save.pro.ProGateHost
import app.shelvr.save.pro.activityPro
import app.shelvr.save.pro.rememberProGate
import app.shelvr.save.social.Notice
import app.shelvr.save.social.SocialRoute
import coil3.compose.AsyncImage
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch

object PassportMoments {
    data class Moment(val account: String?, val text: String)

    val message = MutableStateFlow<Moment?>(null)
}

private val TILTS = listOf(-6f, 4f, -3f, 7f)

@Composable
fun PassportDestination(route: SocialRoute, open: (String) -> Unit, replace: (String) -> Unit, back: () -> Unit, isTop: () -> Boolean) {
    val context = LocalContext.current
    when (route) {
        is SocialRoute.Passport -> route.cardCity?.let { PassportCardScreen(it, back) } ?: PassportScreen(open, back)
        SocialRoute.Story -> PassportStoryScreen(back)
        is SocialRoute.Friend -> FriendPassportScreen(route.token, route.compare, back)
        is SocialRoute.StampPlaces -> StampPlacesScreen(route.city, back) { message ->
            PassportMoments.message.value = PassportMoments.Moment(cityBackend(context).userId, message)
            if (isTop()) back()
        }
        SocialRoute.CityStamps -> CityStampsScreen(back)
        else -> Unit
    }
}

@Composable
private fun rememberPassportData(backend: CityBackend, retry: Int): Triple<Loaded<List<PassportStamp>>, Loaded<List<PassportCityStamp>>, Loaded<List<PassportCompletion>>> {
    val stamps by backend.collect<List<PassportStamp>>(PassportCalls.stamps(), "stamps" to retry)
    val cities by backend.collect<List<PassportCityStamp>>(PassportCalls.cityStamps(), "cities" to retry)
    val completion by backend.collect<List<PassportCompletion>>(PassportCalls.completion(), "completion" to retry)
    return Triple(stamps, cities, completion)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PassportScreen(open: (String) -> Unit, back: () -> Unit) {
    val backend = rememberCityBackend()
    var retry by remember { mutableStateOf(0) }
    val (stampsState, citiesState, completionState) = rememberPassportData(backend, retry)
    var selected by remember { mutableStateOf<PassportStamp?>(null) }
    var booklet by remember { mutableStateOf(false) }
    var opened by rememberSaveable { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(Unit) {
        PassportMoments.message.filterNotNull().collect {
            PassportMoments.message.value = null
            if (it.account == backend.userId) snackbar.showSnackbar(it.text)
        }
    }
    val stamps = stampsState.value
    LaunchedEffect(stamps != null) {
        if (stamps != null && !opened) {
            opened = true
            Analytics.capture("passport_opened", mapOf("places" to stamps.size))
        }
    }
    val cities = citiesState.value
    val completion = completionState.value.orEmpty()
    val failed = listOf(stampsState, citiesState, completionState).any { it is Loaded.Failed }
    CityScaffold(stringResource(R.string.passport_title), back, snackbar, actions = {
        PassportActions(hasPlaces = stamps?.isNotEmpty() == true, open = open)
    }) { padding ->
        when {
            stamps == null && failed -> RetryBox({ retry++ }, Modifier.padding(padding))
            stamps == null -> Loading(Modifier.padding(padding))
            else -> {
                val pages = PassportPages.of(stamps, completion, cities.orEmpty())
                val counts = StampCity.counts(stamps, cities.orEmpty())
                val stamped = BookletPage.pages(cities.orEmpty()).filterIsInstance<BookletPage.City>().map { it.city }
                LazyColumn(
                    Modifier.fillMaxSize().testTag("passport"),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(
                        start = 20.dp, end = 20.dp, top = padding.calculateTopPadding() + 12.dp, bottom = padding.calculateBottomPadding() + 24.dp,
                    ),
                    verticalArrangement = Arrangement.spacedBy(18.dp),
                ) {
                    item(key = "cover") { Cover(stamps.size, counts) }
                    if (stamped.isNotEmpty()) item(key = "stamps") { StampsCard(stamped) { booklet = true } }
                    if (cities != null && completionState !is Loaded.Failed) {
                        item(key = "badges") { Paper { BadgesCard(cities, completion) } }
                    }
                    item(key = "been") {
                        Paper(Modifier.clickable { open("/already-been") }.testTag("passport_been")) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                Icon(Icons.Filled.CheckCircle, null, tint = MaterialTheme.colorScheme.primary)
                                Text(stringResource(R.string.passport_beenSomewhere), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                    items(pages.sections, key = { "section-" + it.id }) { section ->
                        CityCard(section, select = { selected = it }, open = open)
                    }
                    if (pages.sections.isEmpty() && cities?.isEmpty() == true) {
                        item(key = "empty") {
                            EmptyState(Icons.Filled.Star, stringResource(R.string.passport_beenSomewhere), stringResource(R.string.passport_beenBody))
                        }
                    }
                    if (failed) item(key = "retry") { RetryBox({ retry++ }) }
                }
            }
        }
    }
    if (booklet) PassportBooklet(cities.orEmpty(), StampCity.counts(stamps.orEmpty(), cities.orEmpty())) { booklet = false }
    selected?.let { stamp ->
        ModalBottomSheet(onDismissRequest = { selected = null }) {
            StampDetail(stamp) { route ->
                selected = null
                route?.let(open)
            }
        }
    }
}

@Composable
fun Paper(modifier: Modifier = Modifier, seed: UInt? = null, content: @Composable () -> Unit) {
    Card(
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
        modifier = modifier.fillMaxWidth(),
    ) {
        Box {
            seed?.let { ContourPaper(it, Modifier.matchParentSize()) }
            Box(Modifier.padding(14.dp)) { content() }
        }
    }
}

@Composable
private fun Cover(places: Int, counts: StampCity.Counts) {
    Paper(seed = 3u) {
        Row(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
            Count(places, R.string.passport_places, Modifier.weight(1f))
            Count(counts.cities, R.string.passport_cities, Modifier.weight(1f))
            if (counts.countries > 0) Count(counts.countries, R.string.passport_countries, Modifier.weight(1f))
        }
    }
}

@Composable
fun Count(number: Int, label: Int, modifier: Modifier = Modifier) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(number.toString(), style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
        Text(stringResource(label).uppercase(), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StampsCard(stamped: List<StampCity>, openBooklet: () -> Unit) {
    Paper(Modifier.clickable(onClick = openBooklet).testTag("passport_stamps"), seed = 7u) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(stringResource(R.string.cityStamps_title), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                stamped.forEachIndexed { index, city -> CityStamp(city, 96.dp, TILTS[index % TILTS.size]) }
            }
        }
    }
}

@Composable
private fun CityCard(section: PassportSection, select: (PassportStamp) -> Unit, open: (String) -> Unit) {
    Paper(Modifier.testTag("passport_city")) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                section.cityStamp?.let { CityStamp(it, 56.dp) }
                Column {
                    Text(section.city ?: stringResource(R.string.passport_elsewhere), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    section.completion?.let {
                        Text(
                            copy(R.string.passport_ringCount, "visited" to it.stamped.toString(), "total" to it.total.toString()),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
            section.places.forEach { stamp -> StampRow(stamp) { select(stamp) } }
            val city = section.city
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val row = section.completion
                if (city != null && row != null && row.stamped < row.total) {
                    AssistChip(onClick = { open("/next-to-stamp?city=" + android.net.Uri.encode(city)) }, label = { Text(stringResource(R.string.passport_nextTitle)) })
                }
                if (city != null && section.places.isNotEmpty()) {
                    AssistChip(
                        onClick = { open("/passport-card?city=" + android.net.Uri.encode(city)) },
                        label = { Text(copy(R.string.passport_shareCity, "city" to city)) },
                        leadingIcon = { Icon(Icons.Filled.Share, null, Modifier.size(18.dp)) },
                    )
                }
            }
        }
    }
}

@Composable
private fun StampRow(stamp: PassportStamp, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(onClick = onClick).testTag("passport_stamp"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(46.dp).clip(CircleShape).background(MaterialTheme.colorScheme.background), contentAlignment = Alignment.Center) {
            if (stamp.cover != null) {
                AsyncImage(stamp.cover, null, Modifier.matchParentSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
            } else {
                Icon(Icons.Filled.Star, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Column(Modifier.weight(1f)) {
            Text(stamp.name)
            stamp.dateMillis?.let { Text(formatDate(it), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        Icon(Icons.Filled.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

fun formatDate(millis: Long, style: Int = DateFormat.MEDIUM): String = DateFormat.getDateInstance(style).format(Date(millis))

@Composable
private fun StampDetail(stamp: PassportStamp, finish: (String?) -> Unit) {
    val backend = rememberCityBackend()
    val gate = rememberProGate("passport")
    val busy by gate.busy.collectAsStateWithLifecycle()
    var remove by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stamp.name, style = MaterialTheme.typography.headlineSmall)
        stamp.cover?.let {
            AsyncImage(it, stringResource(R.string.passport_coverCredit), Modifier.fillMaxWidth().heightIn(max = 240.dp).clip(RoundedCornerShape(16.dp)))
        }
        stamp.city?.let { Text(stringResource(R.string.homePlaces_cities) + " · " + it) }
        Text(stamp.dateMillis?.let { stringResource(R.string.passport_wentNoDate) + " · " + formatDate(it, DateFormat.LONG) } ?: stringResource(R.string.passport_wentNoDate))
        stamp.itemId?.let { item ->
            TextButton(onClick = { finish("/item/" + android.net.Uri.encode(item)) }) { Text(stringResource(R.string.trip_openSave)) }
        }
        stamp.city?.let { city ->
            TextButton(onClick = { finish("/passport-card?city=" + android.net.Uri.encode(city) + "&surface=stamp") }) {
                Text(copy(R.string.passport_shareCity, "city" to city))
            }
        }
        TextButton(onClick = { remove = true }, enabled = !busy, modifier = Modifier.testTag("passport_remove_stamp")) {
            Text(stringResource(R.string.passport_removeStamp), color = MaterialTheme.colorScheme.error)
        }
        Spacer(Modifier.size(16.dp))
    }
    if (remove) {
        AlertDialog(
            onDismissRequest = { remove = false },
            title = { Text(stringResource(R.string.passport_removeStamp)) },
            text = { Text(stamp.name) },
            confirmButton = {
                TextButton(onClick = {
                    remove = false
                    gate.run({
                        backend.perform(PassportCalls.removeStamp(stamp))
                        finish(null)
                    })
                }) { Text(stringResource(R.string.passport_removeStamp), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { remove = false }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
    ProGateHost(gate, activityPro())
}

@Composable
private fun PassportActions(hasPlaces: Boolean, open: (String) -> Unit) {
    val backend = rememberCityBackend()
    val scope = rememberCoroutineScope()
    var menu by remember { mutableStateOf(false) }
    var stopping by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var attempt by remember { mutableStateOf(0) }
    val token by backend.collect<String?>(PassportCalls.myShare(), attempt)
    Box {
        IconButton(onClick = { menu = true }, enabled = !busy, modifier = Modifier.testTag("passport_actions")) {
            Icon(Icons.Filled.MoreVert, stringResource(R.string.passport_title))
        }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            DropdownMenuItem(text = { Text(stringResource(R.string.cityStamps_add)) }, onClick = { menu = false; open("/city-stamps") })
            if (hasPlaces) {
                DropdownMenuItem(text = { Text(stringResource(R.string.passportShare_share)) }, onClick = { menu = false; open("/passport-story") })
            }
            if (token is Loaded.Failed) {
                DropdownMenuItem(text = { Text(stringResource(R.string.common_retry)) }, onClick = { menu = false; attempt++ })
            }
            if (token.value != null) {
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.passportShare_stopSetting), color = MaterialTheme.colorScheme.error) },
                    onClick = { menu = false; stopping = true },
                )
            }
        }
    }
    if (stopping) {
        AlertDialog(
            onDismissRequest = { stopping = false },
            title = { Text(stringResource(R.string.passportShare_stopTitle)) },
            text = { Text(stringResource(R.string.passportShare_stopBody)) },
            confirmButton = {
                TextButton(onClick = {
                    stopping = false
                    busy = true
                    scope.launch {
                        try {
                            backend.perform(PassportCalls.stopSharing())
                        } catch (error: Exception) {
                            if (error is kotlinx.coroutines.CancellationException) throw error
                            failed = true
                        } finally {
                            busy = false
                        }
                    }
                }) { Text(stringResource(R.string.passportShare_stop), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { stopping = false }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
    if (failed) Notice(stringResource(R.string.errors_unexpectedTitle)) { failed = false }
}

@Composable
private fun BadgesCard(cities: List<PassportCityStamp>, completion: List<PassportCompletion>) {
    val backend = rememberCityBackend()
    val context = LocalContext.current
    val gate = rememberProGate("passport")
    var attempt by remember { mutableStateOf(0) }
    val entitlement by backend.collect<PassportEntitlement>(PassportCalls.entitlement(), "entitlement" to attempt)
    val stamps by backend.collect<List<BadgeStamp>>(PassportCalls.badgeStamps(), "badges" to attempt)
    val token by backend.collect<String?>(PassportCalls.myShare())
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val expires = entitlement.value?.expiresAt
    LaunchedEffect(expires) {
        now = System.currentTimeMillis()
        val wait = (expires ?: return@LaunchedEffect).toLong() - now
        if (wait > 0) delay(wait)
        now = System.currentTimeMillis()
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.testTag("passport_badges")) {
        Text(stringResource(R.string.badges_title), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        val plan = entitlement.value
        val rows = stamps.value
        when {
            plan != null && rows != null -> {
                val locked = !plan.active(now)
                PassportBadge.visible(rows, cities, completion, locked).forEach { state ->
                    val title = stringResource(PassportCopy.badge(state.id))
                    val message = copy(R.string.badges_shareMessage, "badge" to title)
                    val share = token.value?.let { PassportCalls.passportUrl(it, SocialRoute.preview) }
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(enabled = locked || state.earned) {
                            if (locked) gate.askToPurchase() else shareText(context, listOfNotNull(message, share).joinToString("\n"))
                        },
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Icon(
                            if (locked) Icons.Filled.Lock else Icons.Filled.Star,
                            null,
                            tint = if (state.earned && !locked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Text(title, Modifier.weight(1f))
                        if (state.earned && !locked) {
                            Icon(Icons.Filled.Share, stringResource(R.string.common_share))
                        } else {
                            Text("${state.have} / ${state.badge.goal}", style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
            }
            entitlement is Loaded.Failed || stamps is Loaded.Failed -> OutlinedButton(onClick = { attempt++ }) { Text(stringResource(R.string.common_retry)) }
            else -> Loading()
        }
    }
    ProGateHost(gate, activityPro())
}

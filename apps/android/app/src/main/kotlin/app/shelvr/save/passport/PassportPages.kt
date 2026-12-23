package app.shelvr.save.passport

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.shelvr.kit.passport.BookletPage
import app.shelvr.kit.passport.FriendPassport
import app.shelvr.kit.passport.PassportCalls
import app.shelvr.kit.passport.PassportCityStamp
import app.shelvr.kit.passport.PassportComparison
import app.shelvr.kit.passport.PassportPages
import app.shelvr.kit.passport.PassportSection
import app.shelvr.kit.passport.PassportStamp
import app.shelvr.kit.passport.PassportStory
import app.shelvr.kit.passport.SavedFriendPlaces
import app.shelvr.kit.passport.StampCity
import app.shelvr.kit.passport.UnstampedPlace
import app.shelvr.save.R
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
import app.shelvr.save.city.shareImage
import app.shelvr.save.city.shareText
import app.shelvr.save.city.value
import app.shelvr.save.platform.copy
import app.shelvr.save.pro.ProGateHost
import app.shelvr.save.pro.activityPro
import app.shelvr.save.pro.rememberProGate
import app.shelvr.save.social.Notice
import app.shelvr.save.social.SocialRoute
import coil3.compose.AsyncImage
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.launch

private val CARD_PAPER = Color(0xFFFFF2D1)
private const val STAMP_LIMIT = 60

@Composable
fun PassportCardScreen(city: String, back: () -> Unit) {
    val backend = rememberCityBackend()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val layer = rememberGraphicsLayer()
    val snackbar = remember { SnackbarHostState() }
    val failure = stringResource(R.string.errors_tryAgain)
    var retry by remember { mutableStateOf(0) }
    var sharing by remember { mutableStateOf(false) }
    val stamps by backend.collect<List<PassportStamp>>(PassportCalls.stamps(), "stamps" to retry)
    val cities by backend.collect<List<PassportCityStamp>>(PassportCalls.cityStamps(), "cities" to retry)
    val completion by backend.collect<List<app.shelvr.kit.passport.PassportCompletion>>(PassportCalls.completion(), "completion" to retry)
    CityScaffold(city, back, snackbar) { padding ->
        val rows = stamps.value
        when {
            rows == null && stamps is Loaded.Failed -> RetryBox({ retry++ }, Modifier.padding(padding))
            rows == null -> Loading(Modifier.padding(padding))
            else -> {
                val section = PassportPages.of(rows, completion.value.orEmpty(), cities.value.orEmpty()).sections
                    .firstOrNull { it.id == PassportSection.cityKey(city) }?.takeIf { it.places.isNotEmpty() }
                if (section == null) {
                    EmptyState(Icons.Filled.Star, copy(R.string.passport_nextEmpty, "city" to city), null, Modifier.padding(padding))
                } else {
                    Column(
                        Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(16.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        Box(Modifier.width(350.dp).drawWithContent { layer.record { this@drawWithContent.drawContent() }; drawLayer(layer) }) {
                            PassportCardArt(section)
                        }
                        PrimaryButton(copy(R.string.passport_shareCity, "city" to city), enabled = !sharing, modifier = Modifier.testTag("passport_card_share"), onClick = {
                            sharing = true
                            scope.launch {
                                try {
                                    shareImage(context, city, layer.toImageBitmap().asAndroidBitmap())
                                } catch (error: Exception) {
                                    if (error is kotlinx.coroutines.CancellationException) throw error
                                    snackbar.showSnackbar(failure)
                                } finally {
                                    sharing = false
                                }
                            }
                        })
                    }
                }
            }
        }
    }
}

@Composable
private fun PassportCardArt(section: PassportSection) {
    Column(
        Modifier.fillMaxWidth().background(CARD_PAPER, RoundedCornerShape(18.dp)).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text(stringResource(R.string.passport_cardKicker).uppercase(), color = Color.Black, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
        Text(section.city ?: stringResource(R.string.passport_elsewhere), color = Color.Black, style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold)
        val locale = LocalConfiguration.current.locales[0]
        section.monthMillis?.let {
            val month = java.text.SimpleDateFormat("LLLL yyyy", locale).format(java.util.Date(it))
            Text(month, color = Color.Black, style = MaterialTheme.typography.bodyMedium)
        }
        HorizontalDivider(color = Color.Black.copy(alpha = 0.2f))
        section.cardPlaces.forEachIndexed { index, place ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
                Text((index + 1).toString(), color = Color.Black, style = MaterialTheme.typography.labelMedium)
                Text(place.name, color = Color.Black, style = MaterialTheme.typography.titleLarge)
            }
        }
        if (section.places.size > section.cardPlaces.size) {
            Text("+${section.places.size - section.cardPlaces.size}", color = Color.Black)
        }
        HorizontalDivider(color = Color.Black.copy(alpha = 0.2f))
        Text(stringResource(PassportCopy.source(section.source)), color = Color.Black, style = MaterialTheme.typography.bodyMedium)
        Text(stringResource(R.string.passport_cardWent), color = Color.Black, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
    }
}

@Composable
fun PassportBooklet(cities: List<PassportCityStamp>, counts: StampCity.Counts, close: () -> Unit) {
    val pages = remember(cities) { BookletPage.pages(cities) }
    val pager = rememberPagerState { pages.size }
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Box(Modifier.fillMaxSize().testTag("passport_booklet")) {
                HorizontalPager(pager, Modifier.fillMaxSize().padding(start = 24.dp, end = 24.dp, top = 72.dp, bottom = 56.dp)) { index ->
                    val page = pages[index]
                    val seed = (page as? BookletPage.City)?.let { (StampCity.catalog.indexOfFirst { c -> c.id == it.city.id } + 1).toUInt() } ?: 1000u
                    Box(
                        Modifier.fillMaxSize().padding(horizontal = 4.dp).clip(RoundedCornerShape(22.dp))
                            .background(MaterialTheme.colorScheme.surfaceContainer)
                            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(22.dp)),
                        contentAlignment = Alignment.Center,
                    ) {
                        ContourPaper(seed, Modifier.fillMaxSize())
                        when (page) {
                            BookletPage.Cover -> Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(24.dp)) {
                                Text(stringResource(R.string.passport_title), style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                                Row(horizontalArrangement = Arrangement.spacedBy(32.dp)) {
                                    Count(counts.cities, R.string.passport_cities)
                                    if (counts.countries > 0) Count(counts.countries, R.string.passport_countries)
                                }
                            }
                            is BookletPage.City -> Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(28.dp)) {
                                Text(
                                    stringResource(R.string.cityStamps_title).uppercase(),
                                    style = MaterialTheme.typography.labelMedium,
                                    letterSpacing = 4.sp,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                CityStamp(page.city, 200.dp, if (seed % 2u == 0u) 5f else -5f)
                                Text(formatDate(page.stampedMillis, java.text.DateFormat.LONG), style = MaterialTheme.typography.titleMedium)
                            }
                        }
                    }
                }
                IconButton(onClick = close, modifier = Modifier.align(Alignment.TopEnd).padding(16.dp)) {
                    Icon(Icons.Filled.Close, stringResource(R.string.common_close))
                }
                Text(
                    "${pager.currentPage + 1} / ${pages.size}",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 16.dp),
                )
            }
        }
    }
}

@Composable
fun PassportStoryScreen(back: () -> Unit) {
    val backend = rememberCityBackend()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val layer = rememberGraphicsLayer()
    var retry by remember { mutableStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var link by remember { mutableStateOf<String?>(null) }
    val settled = remember { mutableStateMapOf<String?, Boolean>() }
    val stamps by backend.collect<List<PassportStamp>>(PassportCalls.stamps(), "stamps" to retry)
    val cities by backend.collect<List<PassportCityStamp>>(PassportCalls.cityStamps(), "cities" to retry)
    val together by backend.collect<Double>(PassportCalls.together(), "together" to retry)
    val labels = PassportCopy.cities.mapValues { stringResource(it.value) }
    CityScaffold(stringResource(R.string.passportStory_screenTitle), back) { padding ->
        val rows = stamps.value
        when {
            rows == null && stamps is Loaded.Failed -> RetryBox({ retry++ }, Modifier.padding(padding))
            rows == null -> Loading(Modifier.padding(padding))
            else -> {
                val cityReady = cities !is Loaded.Loading
                val togetherReady = together !is Loaded.Loading
                val totalTogether = minOf(together.value?.toInt() ?: 0, rows.size)
                val story = PassportStory.of(rows, cities.value.orEmpty()) { labels.getValue(it.id) }
                val export: (Boolean) -> Unit = { asLink ->
                    busy = true
                    scope.launch {
                        try {
                            val url = PassportCalls.passportUrl(backend.mutate<String>(PassportCalls.share()), SocialRoute.preview)
                            if (asLink) {
                                shareText(context, url)
                            } else {
                                link = url
                                withFrameNanos {}
                                withFrameNanos {}
                                shareImage(context, "Shelvr", layer.toImageBitmap().asAndroidBitmap())
                            }
                        } catch (error: Exception) {
                            if (error is kotlinx.coroutines.CancellationException) throw error
                            failed = true
                        } finally {
                            busy = false
                        }
                    }
                }
                Column(
                    Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    Box(Modifier.width(320.dp).drawWithContent { layer.record { this@drawWithContent.drawContent() }; drawLayer(layer) }) {
                        StoryCard(story, totalTogether, link) { settled[it] = true }
                    }
                    PrimaryButton(
                        stringResource(R.string.common_share),
                        enabled = !busy && story.places > 0 && cityReady && togetherReady && story.photos.all { settled[it.cover] == true },
                        modifier = Modifier.testTag("passport_story_share"),
                        onClick = { export(false) },
                    )
                    TextButton(onClick = { export(true) }, enabled = !busy) { Text(stringResource(R.string.passportStory_shareLink)) }
                    Text(stringResource(R.string.passportStory_linkNotePassportMenu), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
    if (failed) Notice(stringResource(R.string.errors_tryAgain)) { failed = false }
}

@Composable
private fun StoryCard(story: PassportStory, together: Int, link: String?, loaded: (String?) -> Unit) {
    Column(
        Modifier.fillMaxWidth().height(569.dp).background(CARD_PAPER, RoundedCornerShape(20.dp)).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text(
            copy(R.string.passportStory_kicker, "year" to LocalDate.now(ZoneId.systemDefault()).year.toString()),
            color = Color.Black,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Bold,
        )
        Text(story.places.toString(), color = Color.Black, fontSize = 56.sp, fontWeight = FontWeight.Black)
        Text(
            copy(if (story.fromReels) R.plurals.passportStory_titleReels else R.plurals.passportStory_titleSaved, story.places),
            color = Color.Black,
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(copy(R.plurals.passport_citiesCount, story.cities), color = Color.Black)
            if (story.countries > 0) Text(copy(R.plurals.passport_countriesCount, story.countries), color = Color.Black)
        }
        if (story.cityNames.isNotEmpty()) {
            Text(story.cityNames.joinToString(" · "), color = Color.Black, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        }
        if (story.photos.isNotEmpty()) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                story.photos.forEach { photo ->
                    AsyncImage(
                        photo.cover,
                        photo.name,
                        Modifier.size(56.dp).clip(CircleShape),
                        contentScale = ContentScale.Crop,
                        onSuccess = { loaded(photo.cover) },
                        onError = { loaded(photo.cover) },
                    )
                }
            }
        }
        if (together > 0) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(Icons.Filled.Person, null, tint = Color.Black)
                Text(copy(R.plurals.passportStory_together, together), color = Color.Black)
            }
        }
        Spacer(Modifier.weight(1f))
        HorizontalDivider(color = Color.Black.copy(alpha = 0.2f))
        Text(stringResource(R.string.passportStory_tagline), color = Color.Black, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Text("Shelvr", color = Color.Black, style = MaterialTheme.typography.titleMedium)
        if (link != null) Text(link, color = Color.Black, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
fun StampPlacesScreen(city: String?, back: () -> Unit, finished: (String) -> Unit) {
    val backend = rememberCityBackend()
    val context = LocalContext.current
    val gate = rememberProGate("passport")
    val busy by gate.busy.collectAsStateWithLifecycle()
    var retry by remember { mutableStateOf(0) }
    var picked by rememberSaveable { mutableStateOf(setOf<String>()) }
    val places by backend.collect<List<UnstampedPlace>>(PassportCalls.unstamped(city), city to retry)
    CityScaffold(stringResource(if (city == null) R.string.passport_beenTitle else R.string.passport_nextTitle), back) { padding ->
        when (val state = places) {
            Loaded.Loading -> Loading(Modifier.padding(padding))
            is Loaded.Failed -> RetryBox({ retry++ }, Modifier.padding(padding))
            is Loaded.Ready -> if (state.value.isEmpty()) {
                EmptyState(
                    Icons.Filled.Star,
                    city?.let { copy(R.string.passport_nextEmpty, "city" to it) } ?: stringResource(R.string.passport_nothingToStamp),
                    null,
                    Modifier.padding(padding),
                )
            } else {
                val chosen = state.value.filter { it.id in picked }
                Column(Modifier.fillMaxSize().padding(padding)) {
                    LazyColumn(Modifier.weight(1f).testTag("stamp_places")) {
                        for ((name, rows) in UnstampedPlace.groups(state.value)) {
                            item(key = "city-$name") {
                                Text(name, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 4.dp))
                            }
                            val similar = rows.groupBy { it.name.lowercase() to it.title.orEmpty().lowercase() }
                            items(rows, key = { it.id }) { place ->
                                val twins = similar[place.name.lowercase() to place.title.orEmpty().lowercase()].orEmpty()
                                val on = place.id in picked
                                ListItem(
                                    headlineContent = { Text(place.name) },
                                    supportingContent = {
                                        Column {
                                            place.title?.takeIf { it.isNotEmpty() }?.let { Text(it) }
                                            if (twins.size > 1) Text(place.coordinates, style = MaterialTheme.typography.bodySmall)
                                        }
                                    },
                                    trailingContent = {
                                        val tint = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline
                                        when {
                                            city == null -> Icon(if (on) Icons.Filled.CheckCircle else Icons.Outlined.CheckCircle, null, tint = tint)
                                            on -> Icon(Icons.Filled.Star, null, tint = tint)
                                            else -> Icon(painterResource(R.drawable.ic_star_outline), null, tint = tint)
                                        }
                                    },
                                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                                    modifier = if (city != null) {
                                        Modifier.clickable(enabled = !busy, role = Role.Button) {
                                            gate.run({
                                                backend.perform(PassportCalls.stampNow(place))
                                                finished(context.copy(R.string.passport_momentStamped, "name" to place.name))
                                            })
                                        }.testTag("stamp_place")
                                    } else {
                                        Modifier.toggleable(value = on, enabled = !busy && (on || chosen.size < STAMP_LIMIT), role = Role.Checkbox) {
                                            picked = if (it) picked + place.id else picked - place.id
                                        }.testTag("stamp_place")
                                    },
                                )
                            }
                        }
                    }
                    if (city == null) {
                        PrimaryButton(
                            copy(R.plurals.passport_stampCount, chosen.size),
                            enabled = chosen.isNotEmpty() && !busy,
                            modifier = Modifier.padding(16.dp).testTag("stamp_before"),
                            onClick = {
                                gate.run({
                                    val count = backend.mutate<Double>(PassportCalls.stampBefore(chosen)).toInt()
                                    finished(context.copy(R.plurals.passport_momentBulk, count))
                                })
                            },
                        )
                    }
                }
            }
        }
    }
    ProGateHost(gate, activityPro())
}

@Composable
fun FriendPassportScreen(token: String, compareInitially: Boolean, back: () -> Unit, signIn: (() -> Unit)? = null) {
    val backend = rememberCityBackend()
    val context = LocalContext.current
    val gate = rememberProGate("passport_friend_places")
    val busy by gate.busy.collectAsStateWithLifecycle()
    var retry by remember { mutableStateOf(0) }
    var compare by rememberSaveable { mutableStateOf(compareInitially) }
    var compareAttempt by remember { mutableStateOf(0) }
    var saved by rememberSaveable { mutableStateOf<Int?>(null) }
    var inactive by remember { mutableStateOf(false) }
    val passport by backend.collect<FriendPassport?>(PassportCalls.preview(token), token to retry)
    val comparison = if (compare) backend.collect<PassportComparison?>(PassportCalls.compare(token), token to compareAttempt).value else null
    val title = passport.value?.ownerName?.let { copy(R.string.passportShare_title, "name" to it) } ?: stringResource(R.string.passportShare_titleNoName)
    val both = stringResource(R.string.passportShare_both)
    val onlyYou = stringResource(R.string.passportShare_onlyYou)
    val onlyThemNoName = stringResource(R.string.passportShare_onlyThemNoName)
    val elsewhere = stringResource(R.string.passport_elsewhere)
    val fromFriendNoName = stringResource(R.string.passportShare_fromFriendNoName)
    val saveLabel = stringResource(R.string.common_save)
    val placesLabel = stringResource(R.string.passport_places)
    CityScaffold(title, back) { padding ->
        when (val state = passport) {
            Loaded.Loading -> Loading(Modifier.padding(padding))
            is Loaded.Failed -> RetryBox({ retry++ }, Modifier.padding(padding))
            is Loaded.Ready -> {
                val row = state.value
                if (row == null || inactive) {
                    DeadPassport(Modifier.padding(padding))
                    return@CityScaffold
                }
                LazyColumn(Modifier.fillMaxSize().testTag("friend_passport"), contentPadding = padding) {
                    item(key = "counts") {
                        Row(Modifier.fillMaxWidth().padding(16.dp)) {
                            Count(row.places, R.string.passport_places, Modifier.weight(1f))
                            Count(row.cities, R.string.passport_cities, Modifier.weight(1f))
                            row.countries?.let { Count(it, R.string.passport_countries, Modifier.weight(1f)) }
                        }
                    }
                    item(key = "compare") {
                        OutlinedButton(onClick = { if (signIn != null) signIn() else compare = !compare }, modifier = Modifier.padding(horizontal = 16.dp).testTag("friend_compare")) {
                            Text(stringResource(R.string.passportShare_compare))
                        }
                    }
                    if (!compare) {
                        row.byCity.forEachIndexed { index, group ->
                            item(key = "group-$index") { Heading(group.city ?: elsewhere) }
                            items(group.names.size, key = { "name-$index-$it" }) { Text(group.names[it], Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) }
                        }
                    } else {
                        when (comparison) {
                            null -> item(key = "comparing") { Loading() }
                            is Loaded.Failed -> item(key = "compare-retry") { RetryBox({ compareAttempt++ }) }
                            is Loaded.Loading -> item(key = "comparing") { Loading() }
                            is Loaded.Ready -> {
                                val result = comparison.value
                                if (result == null) {
                                    item(key = "dead") { DeadPassport(Modifier) }
                                } else {
                                    comparisonGroup("both", result.both, both)
                                    comparisonGroup("them", result.onlyThem, result.ownerName?.let { context.copy(R.string.passportShare_onlyThem, "name" to it) } ?: onlyThemNoName)
                                    comparisonGroup("you", result.onlyYou, onlyYou)
                                    if (result.toSave > 0) {
                                        item(key = "save") {
                                            PrimaryButton("$saveLabel (${result.toSave})", enabled = !busy, modifier = Modifier.padding(16.dp).testTag("friend_save"), onClick = {
                                                val note = result.ownerName?.let { context.copy(R.string.passportShare_fromFriend, "name" to it) }
                                                    ?: fromFriendNoName
                                                gate.run({
                                                    val outcome = backend.mutate<SavedFriendPlaces?>(PassportCalls.saveFriendPlaces(token, note))
                                                    if (outcome == null) inactive = true else saved = (saved ?: 0) + outcome.saved
                                                })
                                            })
                                        }
                                    }
                                    saved?.let { count -> item(key = "saved") { Text("$placesLabel · $count", Modifier.padding(16.dp)) } }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    ProGateHost(gate, activityPro())
}

private fun androidx.compose.foundation.lazy.LazyListScope.comparisonGroup(key: String, rows: List<PassportComparison.Place>, title: String) {
    if (rows.isEmpty()) return
    item(key = "title-$key") { Heading(title) }
    items(rows.size, key = { "$key-$it" }) { index ->
        ListItem(
            headlineContent = { Text(rows[index].name) },
            supportingContent = rows[index].city?.let { { Text(it) } },
            colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        )
    }
}

@Composable
private fun DeadPassport(modifier: Modifier) {
    EmptyState(Icons.Filled.Star, stringResource(R.string.passportShare_deadTitle), stringResource(R.string.passportShare_deadBody), modifier)
}

@Composable
private fun Heading(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 4.dp))
}

@Composable
fun CityStampsScreen(back: () -> Unit) {
    val backend = rememberCityBackend()
    val gate = rememberProGate("passport")
    val busy by gate.busy.collectAsStateWithLifecycle()
    var retry by remember { mutableStateOf(0) }
    var search by rememberSaveable { mutableStateOf("") }
    val cities by backend.collect<List<PassportCityStamp>>(PassportCalls.cityStamps(), retry)
    val labels = PassportCopy.cities.mapValues { stringResource(it.value) }
    CityScaffold(stringResource(R.string.cityStamps_title), back) { padding ->
        when (val state = cities) {
            Loaded.Loading -> Loading(Modifier.padding(padding))
            is Loaded.Failed -> RetryBox({ retry++ }, Modifier.padding(padding), stringResource(R.string.errors_connection))
            is Loaded.Ready -> {
                val held = state.value.map { it.city }.toSet()
                val choices = StampCity.catalog.filter { search.isEmpty() || labels.getValue(it.id).contains(search, ignoreCase = true) }
                LazyColumn(Modifier.fillMaxSize().testTag("city_stamps"), contentPadding = padding) {
                    item(key = "search") {
                        OutlinedTextField(
                            value = search,
                            onValueChange = { search = it },
                            singleLine = true,
                            placeholder = { Text(stringResource(R.string.map_searchPlaceholder)) },
                            modifier = Modifier.fillMaxWidth().padding(16.dp),
                        )
                    }
                    if (choices.isEmpty()) item(key = "none") { Text(stringResource(R.string.cityStamps_noMatch), Modifier.padding(16.dp)) }
                    items(choices, key = { it.id }) { city ->
                        val on = city.id in held
                        ListItem(
                            headlineContent = { Text(labels.getValue(city.id)) },
                            trailingContent = { if (on) Icon(Icons.Filled.CheckCircle, null, tint = MaterialTheme.colorScheme.primary) },
                            colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                            modifier = Modifier.clickable(enabled = !busy) {
                                gate.run({ backend.perform(PassportCalls.changeCityStamp(city.id, add = !on)) })
                            }.testTag("city_stamp_option"),
                        )
                    }
                }
            }
        }
    }
    ProGateHost(gate, activityPro())
}

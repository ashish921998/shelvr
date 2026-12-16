package app.shelvr.save.onboarding

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.shelvr.kit.onboarding.OnboardingProgress
import app.shelvr.kit.onboarding.OnboardingProgress.Step
import app.shelvr.kit.onboarding.SampleReel
import app.shelvr.save.R
import app.shelvr.save.passport.PassportCopy
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.copy
import coil3.compose.AsyncImage
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.android.gms.maps.model.LatLngBounds
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.Marker
import com.google.maps.android.compose.MarkerState
import com.google.maps.android.compose.rememberCameraPositionState
import kotlinx.coroutines.delay

private val SAVED_COUNTS = listOf(
    "Few" to "🌱",
    "TenToFifty" to "📌",
    "FiftyToTwoHundred" to "🗂️",
    "Hundreds" to "🏔️",
    "LostCount" to "🌀",
)
private val SAVED_COPY = mapOf(
    "Few" to R.string.onboardingQ_savedFew,
    "TenToFifty" to R.string.onboardingQ_savedTenToFifty,
    "FiftyToTwoHundred" to R.string.onboardingQ_savedFiftyToTwoHundred,
    "Hundreds" to R.string.onboardingQ_savedHundreds,
    "LostCount" to R.string.onboardingQ_savedLostCount,
)
private val GOALS = listOf(
    Triple("date", "🍷", R.string.onboardingQ_goalDate to R.string.onboardingQ_goalDateBody),
    Triple("travel", "✈️", R.string.onboardingQ_goalTravel to R.string.onboardingQ_goalTravelBody),
    Triple("food", "🍜", R.string.onboardingQ_goalFood to R.string.onboardingQ_goalFoodBody),
)
private val OPENER_PHOTOS = listOf("your-cities.webp", "san-francisco-places.webp", "san-francisco-date.webp", "san-francisco-trip.webp")

@Composable
fun OnboardingStepContent(
    progress: OnboardingProgress,
    reels: List<SampleReel>,
    reel: SampleReel?,
    cityName: String?,
    carousel: Int,
    onCarousel: (Int) -> Unit,
    update: (OnboardingProgress) -> Unit,
    proceed: () -> Unit,
) {
    when (progress.step) {
        Step.OPENER -> OnboardingOpener()
        Step.SAVED_COUNT -> {
            Title(stringResource(R.string.onboardingQ_savedTitle))
            SAVED_COUNTS.forEach { (count, emoji) ->
                Choice(stringResource(SAVED_COPY.getValue(count)), emoji, null, progress.savedCount == count, "choice_$count") {
                    update(progress.copy(savedCount = count))
                }
            }
        }
        Step.GOAL -> {
            Title(stringResource(R.string.onboardingQ_goalTitle))
            GOALS.forEach { (goal, emoji, labels) ->
                Choice(stringResource(labels.first), emoji, stringResource(labels.second), goal in progress.goals, "choice_$goal") {
                    update(progress.copy(goals = if (goal in progress.goals) progress.goals - goal else progress.goals + goal))
                }
            }
            val every = progress.goals == OnboardingProgress.EVERY_GOAL
            Choice(stringResource(R.string.onboardingQ_goalEverything), "✨", null, every, "choice_everything") {
                update(progress.copy(goals = if (every) emptySet() else OnboardingProgress.EVERY_GOAL))
            }
        }
        Step.BEEN, Step.CITY -> CityStep(progress, reels, update, proceed)
        Step.CHART -> ChartStep(progress)
        Step.CITY_ECHO -> if (cityName != null) {
            Statement(copy(if (progress.city == null) R.string.onboardingStatement_cityStart else R.string.onboardingStatement_cityPicked, "city" to cityName))
        }
        Step.AHA_SHARE -> {
            Title(stringResource(R.string.aha_shareTitle))
            if (reel != null) {
                val uri = LocalUriHandler.current
                Card(Modifier.clickable { runCatching { uri.openUri(reel.url) } }.testTag("onboarding_reel")) {
                    Box(Modifier.fillMaxWidth().height(200.dp).clip(RoundedCornerShape(14.dp))) {
                        AsyncImage(
                            model = OnboardingStore.picture("city-${reel.id}.jpg"),
                            contentDescription = null,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize(),
                        )
                        Icon(
                            Icons.Filled.PlayArrow,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.align(Alignment.Center).size(56.dp),
                        )
                    }
                    Text(copy(R.string.aha_reelBy, "handle" to reel.creator), fontWeight = FontWeight.Bold)
                }
                Text(stringResource(R.string.aha_coachShare))
            }
        }
        Step.FIRST_SAVE -> Statement(stringResource(R.string.onboardingStatement_firstSave), center = true)
        Step.AHA_SPOTS -> if (reel != null && cityName != null) {
            Title(copy(R.string.aha_cityPlaces, "city" to cityName))
            SampleMap(reel)
            reel.places.forEachIndexed { index, place ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(
                        Modifier.size(28.dp).background(MaterialTheme.colorScheme.primary, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("${index + 1}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onPrimary)
                    }
                    Text(place.name, fontWeight = FontWeight.Bold)
                }
            }
            Text(copy(R.string.aha_fromReel, "handle" to reel.creator), style = MaterialTheme.typography.bodySmall)
        }
        Step.CAROUSEL -> if (reel != null && cityName != null) Carousel(progress, reel, cityName, carousel, onCarousel)
        Step.NOTIFICATIONS -> {
            Title(stringResource(R.string.onboardingNotify_title))
            Text(stringResource(R.string.onboardingNotify_sub), color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (reel != null && cityName != null) {
                NotificationPreview(
                    copy(R.string.reminder_tripEveTitle, "city" to cityName),
                    copy(R.plurals.reminder_tripEveBody, reel.places.size),
                )
                reel.places.firstOrNull()?.let { first ->
                    NotificationPreview(stringResource(R.string.reminder_visitTitle), copy(R.string.reminder_visitBody, "title" to first.name))
                }
            }
        }
    }
}

@Composable
private fun Title(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.headlineLarge,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.semantics { heading() },
    )
}

@Composable
private fun Statement(text: String, center: Boolean = false) {
    Box(Modifier.fillMaxWidth().heightIn(min = 280.dp), contentAlignment = if (center) Alignment.Center else Alignment.CenterStart) {
        Text(
            text,
            style = MaterialTheme.typography.displaySmall,
            fontWeight = FontWeight.Bold,
            textAlign = if (center) TextAlign.Center else TextAlign.Start,
            modifier = Modifier.semantics { heading() },
        )
    }
}

@Composable
private fun Card(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Surface(
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.surfaceContainer,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
    }
}

@Composable
private fun Choice(text: String, emoji: String?, detail: String?, selected: Boolean, tag: String, onClick: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 54.dp)
            .clip(shape)
            .background(if (selected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainer)
            .border(1.5.dp, if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, shape)
            .selectable(selected = selected, onClick = onClick)
            .padding(13.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (emoji != null) Text(emoji, style = MaterialTheme.typography.titleLarge)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(text, fontWeight = FontWeight.Bold)
            if (detail != null) Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (selected) Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
    }
}

@Composable
private fun CityStep(progress: OnboardingProgress, reels: List<SampleReel>, update: (OnboardingProgress) -> Unit, proceed: () -> Unit) {
    val been = progress.step == Step.BEEN
    val trip = "travel" in progress.goals && "date" !in progress.goals
    var query by remember(progress.step) { mutableStateOf("") }
    val names = reels.associate { it.id to (PassportCopy.cities[it.id]?.let { id -> stringResource(id) } ?: it.id) }
    Title(
        stringResource(
            when {
                been -> R.string.cityStamps_onboardingTitle
                trip -> R.string.onboardingQ_cityTitleTrip
                else -> R.string.onboardingQ_cityTitleOut
            },
        ),
    )
    Text(stringResource(if (been) R.string.cityStamps_onboardingBody else R.string.onboardingQ_cityBody))
    OutlinedTextField(
        value = query,
        onValueChange = { query = it },
        placeholder = { Text(stringResource(R.string.goal_citySearch)) },
        leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
        singleLine = true,
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier.fillMaxWidth().testTag("onboarding_city_search"),
    )
    val cities = reels
        .filter { query.isBlank() || names.getValue(it.id).contains(query.trim(), ignoreCase = true) || it.id.replace('-', ' ').contains(query.trim(), ignoreCase = true) }
        .sortedBy { names.getValue(it.id) }
    cities.chunked(2).forEach { row ->
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            row.forEach { city ->
                val selected = if (been) city.id in progress.visitedCities else progress.city == city.id
                CityChoice(city, names.getValue(city.id), selected, Modifier.weight(1f)) {
                    if (been) {
                        val visited = if (selected) progress.visitedCities - city.id else progress.visitedCities + city.id
                        update(progress.copy(visitedCities = visited))
                    } else {
                        update(progress.copy(city = city.id))
                        proceed()
                    }
                }
            }
            if (row.size == 1) Spacer(Modifier.weight(1f))
        }
    }
    if (been && cities.isEmpty()) Text(stringResource(R.string.cityStamps_noMatch), color = MaterialTheme.colorScheme.onSurfaceVariant)
    if (!been) {
        OutlinedButton(
            onClick = {
                update(progress.copy(city = null))
                proceed()
            },
            modifier = Modifier.testTag("onboarding_city_any"),
        ) {
            Text(stringResource(if (trip) R.string.interests_cityNotSure else R.string.goal_citySomewhere))
        }
    }
}

@Composable
private fun CityChoice(city: SampleReel, name: String, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Box(
        modifier
            .heightIn(min = 100.dp)
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(
                if (selected) 3.dp else 1.dp,
                if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant,
                shape,
            )
            .selectable(selected = selected, onClick = onClick)
            .testTag("city_${city.id}"),
    ) {
        AsyncImage(
            model = OnboardingStore.picture("city-${city.id}.jpg"),
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.matchParentSize(),
        )
        Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.3f to Color.Transparent, 0.6f to Color.Black.copy(alpha = 0.5f), 1f to Color.Black.copy(alpha = 0.72f))))
        Text(
            name,
            color = Color.White,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.align(Alignment.BottomStart).padding(12.dp),
        )
        if (selected) {
            Icon(
                Icons.Filled.CheckCircle,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.align(Alignment.TopEnd).padding(8.dp).background(Color.Black, CircleShape),
            )
        }
    }
}

@Composable
private fun ChartStep(progress: OnboardingProgress) {
    Title(stringResource(R.string.onboardingChart_title))
    val accent = MaterialTheme.colorScheme.primary
    Canvas(Modifier.fillMaxWidth().height(180.dp)) {
        val values = listOf(0f, 2f, 3f, 5f, 9f, 15f, 22f)
        val step = size.width / (values.size - 1)
        val line = Path()
        values.forEachIndexed { index, value ->
            val x = index * step
            val y = size.height * (1 - value / values.last())
            if (index == 0) line.moveTo(x, y) else line.lineTo(x, y)
        }
        val area = Path().apply {
            addPath(line)
            lineTo(size.width, size.height)
            lineTo(0f, size.height)
            close()
        }
        drawPath(area, Brush.verticalGradient(listOf(accent, Color.Transparent)))
    }
    Labeled(Icons.Filled.Favorite, stringResource(R.string.onboardingChart_lost))
    Labeled(
        Icons.Filled.DateRange,
        stringResource(
            when {
                "date" in progress.goals -> R.string.onboardingChart_goalDate
                "travel" in progress.goals -> R.string.onboardingChart_goalTrip
                else -> R.string.onboardingChart_goalWeekend
            },
        ),
    )
}

@Composable
private fun Labeled(icon: ImageVector, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Icon(icon, contentDescription = null)
        Text(text)
    }
}

@Composable
private fun SampleMap(reel: SampleReel) {
    if (LocalInspectionMode.current || reel.places.isEmpty()) return
    val first = reel.places.first()
    val camera = rememberCameraPositionState { position = CameraPosition.fromLatLngZoom(LatLng(first.lat, first.lng), 12f) }
    var loaded by remember { mutableStateOf(false) }
    LaunchedEffect(loaded, reel.id) {
        if (!loaded || reel.places.size < 2) return@LaunchedEffect
        val bounds = LatLngBounds.builder().apply { reel.places.forEach { include(LatLng(it.lat, it.lng)) } }.build()
        camera.move(CameraUpdateFactory.newLatLngBounds(bounds, 64))
    }
    GoogleMap(
        modifier = Modifier.fillMaxWidth().height(240.dp).clip(RoundedCornerShape(16.dp)).testTag("onboarding_map"),
        cameraPositionState = camera,
        uiSettings = MapUiSettings(
            zoomControlsEnabled = false,
            mapToolbarEnabled = false,
            scrollGesturesEnabled = false,
            zoomGesturesEnabled = false,
            rotationGesturesEnabled = false,
            tiltGesturesEnabled = false,
        ),
        onMapLoaded = { loaded = true },
    ) {
        reel.places.forEach { place ->
            Marker(state = remember(place) { MarkerState(LatLng(place.lat, place.lng)) }, title = place.name)
        }
    }
}

@Composable
private fun Carousel(progress: OnboardingProgress, reel: SampleReel, cityName: String, page: Int, onPage: (Int) -> Unit) {
    val pager = rememberPagerState(initialPage = page) { 3 }
    LaunchedEffect(page) { if (pager.currentPage != page) pager.animateScrollToPage(page) }
    LaunchedEffect(pager.currentPage) { onPage(pager.currentPage) }
    val trip = "travel" in progress.goals && "date" !in progress.goals
    HorizontalPager(pager, Modifier.fillMaxWidth().testTag("onboarding_carousel"), pageSpacing = 16.dp) { index ->
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(18.dp)) {
            Title(stringResource(listOf(R.string.onboardingCarousel_together, R.string.onboardingCarousel_eat, R.string.onboardingCarousel_map)[index]))
            when (index) {
                2 -> {
                    Labeled(Icons.Filled.Search, stringResource(R.string.map_searchPlaceholder))
                    SampleMap(reel)
                }
                else -> Card {
                    Text(
                        if (index == 0) cityName else stringResource(if (trip) R.string.homePlaces_planTrip else R.string.homePlaces_planDate),
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                    )
                    if (index == 0) Labeled(Icons.Filled.Person, stringResource(R.string.sharedLists_invite))
                    reel.places.take(if (index == 1) 2 else reel.places.size).forEach { Labeled(Icons.Filled.Place, it.name) }
                    if (index == 1) Labeled(Icons.Filled.Share, stringResource(if ("date" in progress.goals) R.string.datePlan_send else R.string.common_share))
                }
            }
        }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
        repeat(3) { index ->
            Box(
                Modifier
                    .padding(horizontal = 3.dp)
                    .size(width = if (index == pager.currentPage) 14.dp else 5.dp, height = 5.dp)
                    .background(
                        if (index == pager.currentPage) MaterialTheme.colorScheme.onBackground else MaterialTheme.colorScheme.outline,
                        CircleShape,
                    ),
            )
        }
    }
}

@Composable
private fun NotificationPreview(title: String, message: String) {
    Card {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(
                painterResource(R.drawable.ic_notification),
                contentDescription = null,
                modifier = Modifier.size(38.dp).clip(RoundedCornerShape(9.dp)).background(MaterialTheme.colorScheme.primary).padding(7.dp),
                tint = MaterialTheme.colorScheme.onPrimary,
            )
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(title, fontWeight = FontWeight.Bold)
                Text(message, style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}

@Composable
private fun OnboardingOpener() {
    val captions = listOf(
        stringResource(R.string.opener_yourCities),
        stringResource(R.string.onboarding_openerFileTitle) + " " + stringResource(R.string.onboarding_openerFileAccent),
        stringResource(R.string.plan_dateNight),
        stringResource(R.string.trip_yourTripNoCity),
    )
    val pager = rememberPagerState { OPENER_PHOTOS.size }
    var interacted by remember { mutableStateOf(false) }
    val viewed = remember { mutableSetOf<Int>() }
    LaunchedEffect(pager.currentPage) {
        if (viewed.add(pager.currentPage)) Analytics.capture("onboarding_opener_page_viewed", mapOf("page_index" to pager.currentPage))
    }
    val dragged by pager.interactionSource.collectIsDraggedAsState()
    LaunchedEffect(dragged) { if (dragged) interacted = true }
    LaunchedEffect(interacted) {
        while (!interacted) {
            delay(3_000)
            pager.animateScrollToPage((pager.currentPage + 1) % OPENER_PHOTOS.size)
        }
    }
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            "shelvr",
            style = MaterialTheme.typography.displaySmall,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            stringResource(R.string.opener_tagline),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        HorizontalPager(
            pager,
            modifier = Modifier.weight(1f).fillMaxWidth().testTag("onboarding_opener_pager"),
            contentPadding = PaddingValues(horizontal = 56.dp),
            pageSpacing = 12.dp,
        ) { index ->
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                AsyncImage(
                    model = OnboardingStore.picture(OPENER_PHOTOS[index]),
                    contentDescription = captions[index],
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(28.dp)),
                )
            }
        }
        Text(
            captions[pager.currentPage],
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            repeat(OPENER_PHOTOS.size) { index ->
                Box(
                    Modifier
                        .size(width = if (index == pager.currentPage) 14.dp else 5.dp, height = 5.dp)
                        .background(
                            if (index == pager.currentPage) MaterialTheme.colorScheme.onBackground else MaterialTheme.colorScheme.outline,
                            CircleShape,
                        ),
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun PracticeShareGuide(onDismiss: () -> Unit, complete: () -> Unit) {
    var stage by remember { mutableIntStateOf(0) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(
            Modifier.fillMaxWidth().semantics { testTagsAsResourceId = true }.padding(24.dp).testTag("share_guide_$stage"),
            verticalArrangement = Arrangement.spacedBy(18.dp)) {
            Text(
                stringResource(listOf(R.string.aha_coachShare, R.string.aha_coachMore, R.string.aha_coachShelvr)[stage]),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
            if (stage == 2) {
                Text(stringResource(R.string.aha_sheetApps), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(onClick = complete).testTag("share_guide_shelvr"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Icon(
                        painterResource(R.drawable.ic_notification),
                        contentDescription = null,
                        modifier = Modifier.size(40.dp).clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.primary).padding(8.dp),
                        tint = MaterialTheme.colorScheme.onPrimary,
                    )
                    Text("Shelvr", fontWeight = FontWeight.Bold)
                }
            } else {
                val items = if (stage == 0) {
                    listOf(R.string.aha_sheetStory to Icons.Filled.Favorite, R.string.aha_shareMessages to Icons.Filled.Email, R.string.aha_sheetShareTo to Icons.Filled.Share)
                } else {
                    listOf(R.string.aha_sheetMail to Icons.Filled.Email, R.string.aha_sheetNotes to Icons.Filled.Info, R.string.aha_sheetMore to Icons.Filled.MoreVert)
                }
                Row(Modifier.fillMaxWidth()) {
                    items.forEachIndexed { index, (label, icon) ->
                        val active = index == 2
                        Column(
                            Modifier
                                .weight(1f)
                                .then(if (active) Modifier.clickable { stage += 1 }.testTag("share_guide_next") else Modifier)
                                .padding(4.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Box(
                                Modifier.size(50.dp).background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(12.dp)),
                                contentAlignment = Alignment.Center,
                            ) {
                                Icon(icon, contentDescription = null, tint = if (active) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Text(
                                stringResource(label),
                                style = MaterialTheme.typography.labelMedium,
                                textAlign = TextAlign.Center,
                                color = if (active) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }
    }
}

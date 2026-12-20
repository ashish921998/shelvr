package app.shelvr.save.library

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.text.format.DateFormat
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Place
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.withResumed
import app.shelvr.kit.library.EditablePlace
import app.shelvr.kit.library.ItemAnalytics
import app.shelvr.kit.library.LibrarySave
import app.shelvr.kit.library.SaveSpots
import app.shelvr.kit.library.geoUri
import app.shelvr.kit.library.mappedPins
import app.shelvr.kit.library.planRoute
import app.shelvr.save.R
import app.shelvr.save.platform.Analytics
import app.shelvr.save.platform.copy
import coil3.imageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.android.gms.maps.model.LatLngBounds
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.Marker
import com.google.maps.android.compose.MarkerState
import com.google.maps.android.compose.rememberCameraPositionState
import java.io.File
import java.net.URI
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private sealed interface ItemState {
    data object Loading : ItemState

    data object Failed : ItemState

    data class Loaded(val save: LibrarySave?) : ItemState
}

private const val RETRY_TICK_MS = 30_000L

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LibraryItemScreen(
    id: String,
    repository: LibraryRepository,
    open: (LibraryRoute) -> Unit,
    back: () -> Unit,
    leave: () -> Unit,
    openUrl: (String) -> Unit,
    openLink: (String) -> Unit,
    from: String? = null,
) {
    var attempt by remember { mutableIntStateOf(0) }
    var state by remember { mutableStateOf<ItemState>(ItemState.Loading) }
    var busy by remember { mutableStateOf(false) }
    var message by rememberSaveable { mutableStateOf<Int?>(null) }
    var menu by remember { mutableStateOf(false) }
    var confirming by rememberSaveable { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    var sharing by remember { mutableStateOf<Job?>(null) }
    val shareFailed = stringResource(R.string.errors_tryAgain)
    LaunchedEffect(id, attempt) {
        state = ItemState.Loading
        repository.save(id).collect { result -> state = result.fold({ ItemState.Loaded(it) }, { ItemState.Failed }) }
    }
    val save = (state as? ItemState.Loaded)?.save
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val ready = save?.status == "ready"
    var listed by remember(id) { mutableStateOf<List<EditablePlace>?>(null) }
    LaunchedEffect(id, ready) {
        if (ready) repository.places(id).collect { result -> result.onSuccess { listed = it?.places.orEmpty() } }
    }
    var openSent by rememberSaveable(id) { mutableStateOf(false) }
    LaunchedEffect(id, ready) {
        if (!ready) return@LaunchedEffect
        lifecycle.withResumed {}
        if (!openSent) {
            save?.let { opened -> ItemAnalytics.properties(opened)?.let { Analytics.capture("item_opened", it + ("source" to ItemAnalytics.source(from))) } }
            openSent = true
        }
        try {
            repository.markOpened(id)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
        }
    }

    fun act(work: suspend () -> Unit) {
        if (busy) return
        scope.launch {
            busy = true
            try {
                work()
            } finally {
                busy = false
            }
        }
    }

    Scaffold(
        modifier = Modifier.testTag("item_detail"),
        snackbarHost = { SnackbarHost(snackbar) },
        bottomBar = {
            save?.planRoute?.let { route ->
                Button(
                    onClick = { openLink(route) },
                    modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 20.dp, vertical = 12.dp)
                        .heightIn(min = 52.dp).testTag("item_plan"),
                ) { Text(stringResource(R.string.plan_make)) }
            }
        },
        topBar = {
            TopAppBar(
                title = {},
                navigationIcon = { BackButton(back) },
                actions = {
                    if (save != null) {
                        IconButton(onClick = { menu = true }, modifier = Modifier.testTag("item_actions")) {
                            Icon(Icons.Filled.MoreVert, stringResource(R.string.item_actions))
                        }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            val untitled = stringResource(R.string.homePlaces_untitled)
                            val link = webLink(save.url)?.first
                            DropdownMenuItem(
                                text = { Text(stringResource(R.string.common_share)) },
                                onClick = {
                                    menu = false
                                    sharing?.cancel()
                                    sharing = scope.launch { if (!share(context, save, link, save.name(untitled))) snackbar.showSnackbar(shareFailed) }
                                },
                                modifier = Modifier.testTag("item_share"),
                            )
                            if (link != null) {
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.item_copyLink)) },
                                    onClick = {
                                        menu = false
                                        context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(null, link))
                                    },
                                    modifier = Modifier.testTag("item_copy_link"),
                                )
                            }
                            DropdownMenuItem(
                                text = { Text(stringResource(R.string.common_delete), color = MaterialTheme.colorScheme.error) },
                                enabled = !busy,
                                onClick = {
                                    menu = false
                                    confirming = true
                                },
                            )
                        }
                    }
                },
            )
        },
    ) { padding ->
        when (val current = state) {
            ItemState.Loading -> CenteredLoading(Modifier.padding(padding))
            ItemState.Failed -> Column(Modifier.fillMaxSize().padding(padding), verticalArrangement = Arrangement.Center) {
                RetryMessage({ attempt += 1 })
            }
            is ItemState.Loaded -> if (current.save == null) {
                Column(Modifier.fillMaxSize().padding(padding), verticalArrangement = Arrangement.Center) {
                    Message(stringResource(R.string.common_unavailable), icon = ShelvrIcons.Bookmark)
                }
            } else {
                ItemBody(
                    current.save,
                    SaveSpots.of(current.save.placePins.orEmpty(), listed),
                    Modifier.padding(padding),
                    busy = busy,
                    message = message,
                    openUrl = openUrl,
                    editPlaces = { open(LibraryRoute.EditPlaces(id)) },
                    retry = {
                        act {
                            message = try {
                                if (repository.retry(id)) null else R.string.item_stillWorking
                            } catch (error: CancellationException) {
                                throw error
                            } catch (error: Exception) {
                                if (LibraryRepository.needsPro(error)) R.string.item_needs_pro else R.string.errors_retryTitle
                            }
                        }
                    },
                )
            }
        }
    }

    if (confirming) {
        AlertDialog(
            onDismissRequest = { confirming = false },
            title = { Text(stringResource(R.string.item_deleteTitle)) },
            text = { Text(stringResource(R.string.item_deleteBody)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirming = false
                        act {
                            try {
                                repository.delete(id)
                                leave()
                            } catch (error: CancellationException) {
                                throw error
                            } catch (_: Exception) {
                                message = R.string.item_deleteFailed
                            }
                        }
                    },
                    modifier = Modifier.testTag("confirm_delete"),
                ) { Text(stringResource(R.string.item_deleteEverywhere), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirming = false }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
}

@Composable
private fun ItemBody(
    save: LibrarySave,
    spots: SaveSpots,
    modifier: Modifier,
    busy: Boolean,
    message: Int?,
    openUrl: (String) -> Unit,
    editPlaces: () -> Unit,
    retry: () -> Unit,
) {
    var now by remember { mutableDoubleStateOf(System.currentTimeMillis().toDouble()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(RETRY_TICK_MS)
            now = System.currentTimeMillis().toDouble()
        }
    }
    val title = save.name(stringResource(R.string.homePlaces_untitled))
    Column(
        modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        save.cover?.let { cover ->
            RemoteImage(cover, Modifier.fillMaxWidth().heightIn(max = 420.dp).clip(RoundedCornerShape(18.dp)), ContentScale.FillWidth, title)
        }
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, style = MaterialTheme.typography.headlineMedium, modifier = Modifier.semantics { heading() }.testTag("item_title"))
            MetaLine(save, spots.count)
            webLink(save.url)?.let { (url, host) ->
                TextButton(onClick = { openUrl(url) }, contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp)) {
                    Text(copy(R.string.item_openSite, "site" to (save.siteName ?: host)))
                }
            }
        }
        if (save.isProcessing) Text(stringResource(R.string.item_reading), color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (save.status == "failed") Text(stringResource(R.string.homePlaces_reviewFailed))
        if (save.enrichment == "partial") Text(stringResource(R.string.item_partial), style = MaterialTheme.typography.bodyMedium)
        save.note?.let { SelectionContainer { Text(it, style = MaterialTheme.typography.bodyLarge) } }
        PlacesCard(save, spots, editPlaces)
        ItemContents(save, openUrl)
        if (save.mappedPins.isNotEmpty()) PinsMap(save.mappedPins)
        Details(save)
        if (save.canRetry(now)) {
            Button(onClick = retry, enabled = !busy, modifier = Modifier.testTag("item_retry")) { Text(stringResource(R.string.common_retry)) }
        }
        message?.let { Text(stringResource(it), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("item_message")) }
    }
}

private suspend fun share(context: Context, save: LibrarySave, link: String?, name: String): Boolean {
    val image = save.imageUrl?.takeIf { save.type != "note" && save.type != "link" }
    val send = if (image != null) {
        val (file, mime) = imageFile(context, save.id, image) ?: return false
        val uri = FileProvider.getUriForFile(context, context.packageName + ".cityshare", file)
        Intent(Intent.ACTION_SEND)
            .setType(mime)
            .putExtra(Intent.EXTRA_STREAM, uri)
            .apply { clipData = ClipData.newRawUri(null, uri) }
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    } else {
        val text = if (save.type == "note") save.note ?: save.content ?: save.description ?: name else link ?: name
        Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
    }
    context.startActivity(Intent.createChooser(send, null))
    return true
}

private suspend fun imageFile(context: Context, id: String, url: String): Pair<File, String>? {
    val request = ImageRequest.Builder(context).data(url).allowHardware(false).build()
    val bitmap = (context.imageLoader.execute(request) as? SuccessResult)?.image?.toBitmap() ?: return null
    val png = bitmap.hasAlpha()
    return withContext(Dispatchers.IO) {
        runCatching {
            val folder = File(context.cacheDir, "save-images").apply { mkdirs() }
            val stale = System.currentTimeMillis() - 60 * 60 * 1000
            folder.listFiles()?.filter { it.lastModified() < stale }?.forEach { it.delete() }
            val file = File(folder, "$id-${System.nanoTime()}." + if (png) "png" else "jpg")
            val format = if (png) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG
            val written = file.outputStream().use { bitmap.compress(format, 92, it) }
            if (written) file to (if (png) "image/png" else "image/jpeg") else null
        }.getOrNull()
    }
}

private fun webLink(raw: String?): Pair<String, String>? {
    val uri = raw?.let { runCatching { URI(it.trim()) }.getOrNull() } ?: return null
    val host = uri.host ?: return null
    return if (uri.scheme?.lowercase() in setOf("http", "https")) uri.toString() to host else null
}

@Composable
private fun PlacesCard(save: LibrarySave, spots: SaveSpots, editPlaces: () -> Unit) {
    val pins = spots.pins
    if (spots.count == 0 && save.status != "ready") return
    val context = LocalContext.current
    var mapsUnavailable by remember { mutableStateOf(false) }
    if (mapsUnavailable) {
        AlertDialog(
            onDismissRequest = { mapsUnavailable = false },
            confirmButton = { TextButton(onClick = { mapsUnavailable = false }) { Text(stringResource(R.string.common_close)) } },
            title = { Text(stringResource(R.string.common_unavailable)) },
        )
    }
    FeaturedCard(Modifier.testTag("item_places")) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 10.dp)) {
            if (spots.count > 0) {
                Text(stringResource(R.string.passport_places), style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
                if (spots.unmapped.isNotEmpty()) {
                    Text(
                        copy(R.plurals.spots_unmapped, spots.unmapped.size),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.testTag("item_unmapped"),
                    )
                }
                pins.forEach { pin ->
                    Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(
                            Icons.Filled.LocationOn,
                            null,
                            Modifier.size(32.dp).background(MaterialTheme.colorScheme.background, CircleShape).padding(6.dp),
                            tint = MaterialTheme.colorScheme.primary,
                        )
                        Column(Modifier.weight(1f)) {
                            Text(pin.name, style = MaterialTheme.typography.titleSmall)
                            pin.city?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                        }
                        pin.geoUri?.let { uri ->
                            IconButton(
                                onClick = {
                                    val shown = runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri))) }.isSuccess
                                    if (!shown) mapsUnavailable = true
                                },
                                modifier = Modifier.testTag("item_open_maps"),
                            ) { Icon(Icons.AutoMirrored.Filled.Send, copy(R.string.plan_openMapsFor, "name" to pin.name)) }
                        }
                    }
                }
                spots.unmapped.forEach { name ->
                    Row(
                        Modifier.padding(vertical = 8.dp).testTag("item_unmapped_place"),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Icon(
                            Icons.Filled.Place,
                            null,
                            Modifier.size(32.dp).background(MaterialTheme.colorScheme.background, CircleShape).padding(6.dp),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Column(Modifier.weight(1f)) {
                            Text(name, style = MaterialTheme.typography.titleSmall)
                            Text(stringResource(R.string.spots_notOnMap), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
            if (save.status == "ready") {
                TextButton(onClick = editPlaces, contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp), modifier = Modifier.testTag("edit_places")) {
                    Icon(Icons.Filled.Edit, null, Modifier.size(18.dp))
                    Text(stringResource(R.string.placeCorrection_title), Modifier.padding(start = 8.dp))
                }
            }
        }
    }
}

@Composable
private fun MetaLine(save: LibrarySave, count: Int) {
    val locale = LocalConfiguration.current.locales[0]
    val date = remember(save.creationTime, locale) {
        DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "MMMd"), locale)
            .format(Instant.ofEpochMilli(save.creationTime.toLong()).atZone(ZoneId.systemDefault()))
    }
    FlowRow(
        Modifier.testTag("item_meta"),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        save.cities?.firstOrNull()?.let { MetaPart(Icons.Filled.LocationOn, it) }
        if (count > 0) MetaPart(Icons.Filled.Place, copy(R.plurals.passport_placesCount, count))
        MetaPart(Icons.Filled.DateRange, date)
    }
}

@Composable
private fun MetaPart(icon: ImageVector, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Icon(icon, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
internal fun PinsMap(pins: List<EditablePlace>) {
    if (LocalInspectionMode.current) return
    val points = pins.mapNotNull { pin -> pin.lat?.let { lat -> pin.lng?.let { LatLng(lat, it) } } }.distinct()
    val camera = rememberCameraPositionState { position = CameraPosition.fromLatLngZoom(points.first(), 12f) }
    var size by remember { mutableStateOf(IntSize.Zero) }
    Box(Modifier.fillMaxWidth().height(220.dp).clip(RoundedCornerShape(24.dp)).onSizeChanged { size = it }.testTag("item_map")) {
        GoogleMap(
            modifier = Modifier.fillMaxSize(),
            cameraPositionState = camera,
            uiSettings = MapUiSettings(zoomControlsEnabled = false, mapToolbarEnabled = false),
        ) {
            LaunchedEffect(points, size) {
                if (size == IntSize.Zero) return@LaunchedEffect
                if (points.size == 1) {
                    camera.move(CameraUpdateFactory.newLatLngZoom(points[0], 14f))
                } else {
                    val bounds = LatLngBounds.builder().apply { points.forEach { include(it) } }.build()
                    camera.move(CameraUpdateFactory.newLatLngBounds(bounds, size.width, size.height, 96))
                }
            }
            pins.forEach { pin ->
                val lat = pin.lat ?: return@forEach
                val lng = pin.lng ?: return@forEach
                Marker(state = remember(lat, lng) { MarkerState(LatLng(lat, lng)) }, title = pin.name)
            }
        }
    }
}

@Composable
private fun ItemContents(save: LibrarySave, openUrl: (String) -> Unit) {
    save.recipe?.let { recipe ->
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            recipe.name?.let { Text(it, style = MaterialTheme.typography.titleMedium) }
            if (recipe.ingredients.isNotEmpty()) {
                Text(stringResource(R.string.recipe_ingredients), style = MaterialTheme.typography.titleMedium)
                recipe.ingredients.forEach { Text(it) }
            }
            if (recipe.steps.isNotEmpty()) {
                Text(stringResource(R.string.recipe_steps), style = MaterialTheme.typography.titleMedium)
                recipe.steps.forEachIndexed { index, step ->
                    Text(copy(R.string.recipe_stepNumber, "number" to (index + 1).toString()), style = MaterialTheme.typography.labelLarge)
                    Text(step)
                }
            }
        }
    }
    (save.media.orEmpty() + save.articleMedia.orEmpty()).map { it.imageUrl }.filter { it != save.cover }.forEach { image ->
        RemoteImage(image, Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)), ContentScale.FillWidth)
    }
    val products = save.products.orEmpty().mapNotNull { product -> webLink(product.url)?.let { product to it.first } }
    if (products.isNotEmpty()) {
        Column {
            Text(stringResource(R.string.products_shop), style = MaterialTheme.typography.titleMedium)
            products.forEach { (product, url) ->
                TextButton(onClick = { openUrl(url) }, contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp)) {
                    Text(listOfNotNull(product.title, product.price).joinToString(" · "))
                }
            }
        }
    }
}

@Composable
private fun Details(save: LibrarySave) {
    val description = save.description?.takeIf { it.isNotEmpty() }
    val content = save.content?.takeIf { save.note == null && it.isNotEmpty() && it != save.description }
    if (description == null && content == null) return
    var expanded by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().animateContentSize()) {
        Row(
            Modifier.fillMaxWidth().clickable { expanded = !expanded }.heightIn(min = 48.dp).testTag("item_details"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(stringResource(R.string.item_details), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
            Icon(if (expanded) Icons.Filled.KeyboardArrowUp else Icons.Filled.KeyboardArrowDown, null)
        }
        if (expanded) {
            SelectionContainer {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    description?.let { Text(it) }
                    content?.let { Text(it) }
                }
            }
        }
    }
}

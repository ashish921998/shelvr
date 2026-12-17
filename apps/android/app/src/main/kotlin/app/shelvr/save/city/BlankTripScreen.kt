package app.shelvr.save.city

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.net.Uri
import android.os.Build
import android.util.Base64
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.exifinterface.media.ExifInterface
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import app.shelvr.kit.city.BlankTrip
import app.shelvr.kit.city.CityCalls
import app.shelvr.kit.city.CityPlace
import app.shelvr.kit.city.CitySave
import app.shelvr.kit.city.TripMatches
import app.shelvr.kit.city.TripSearchPlace
import app.shelvr.save.R
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.compose.CameraMoveStartedReason
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.Marker
import com.google.maps.android.compose.MarkerState
import com.google.maps.android.compose.rememberCameraPositionState
import java.io.ByteArrayOutputStream
import java.time.LocalDate
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

@Serializable
private data class CityMatch(val locality: String, val location: Point? = null) {
    @Serializable
    data class Point(val lat: Double, val lng: Double)
}

internal class CoverDecoding : ViewModel() {
    class Decoded(val data: ByteArray?)

    var loading by mutableStateOf(false)
        private set
    var result by mutableStateOf<Decoded?>(null)
        private set
    private var job: Job? = null

    fun start(work: suspend () -> ByteArray?) {
        job?.cancel()
        loading = true
        result = null
        job = viewModelScope.launch {
            val data = try {
                work()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                null
            }
            ensureActive()
            result = Decoded(data)
            loading = false
        }
    }

    fun consume(): Decoded? = result.also { result = null }
}

@Composable
fun BlankTripScreen(initialCity: String, navigator: CityNavigator) {
    val backend = rememberCityBackend()
    val context = LocalContext.current
    var name by rememberSaveable { mutableStateOf(BlankTrip.limitedName(initialCity)) }
    var city by rememberSaveable { mutableStateOf(initialCity) }
    var countries by rememberSaveable { mutableStateOf(listOf<String>()) }
    var dated by rememberSaveable { mutableStateOf(true) }
    var start by rememberSaveable { mutableStateOf(LocalDate.now().toString()) }
    var end by rememberSaveable { mutableStateOf(LocalDate.now().plusDays(6).toString()) }
    var days by rememberSaveable { mutableIntStateOf(5) }
    var stayStage by rememberSaveable { mutableStateOf(false) }
    var cover by rememberSaveable { mutableStateOf<ByteArray?>(null) }
    val decoding = viewModel<CoverDecoding>()
    var choosing by remember { mutableStateOf(false) }
    var pickingStart by remember { mutableStateOf(false) }
    var pickingEnd by remember { mutableStateOf(false) }
    val creation = rememberTripCreation()
    val busy = creation.running
    var message by rememberSaveable { mutableStateOf<String?>(null) }
    val coverFailed = stringResource(R.string.trip_setup_cover_failed)
    val editFailed = stringResource(R.string.trip_edit_failed)
    val pro = stringResource(R.string.city_pro_required)
    val startDate = LocalDate.parse(start)
    val endDate = LocalDate.parse(end)
    val count = if (dated) BlankTrip.dayCount(startDate, endDate) else days
    val valid = name.isNotBlank() && name.length <= BlankTrip.NAME_LIMIT && countries.isNotEmpty() && count in 1..BlankTrip.MAX_DAYS
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        val app = context.applicationContext
        decoding.start { withContext(Dispatchers.IO) { coverData(app, uri) } }
    }
    LaunchedEffect(decoding.result) {
        val decoded = decoding.consume() ?: return@LaunchedEffect
        if (decoded.data == null) message = coverFailed else {
            cover = decoded.data
            message = null
        }
    }
    LaunchedEffect(creation.outcome) {
        when (val outcome = creation.outcome) {
            null -> return@LaunchedEffect
            is TripOutcome.Created -> navigator.openLink("/trip-plan/${outcome.id}", replacing = true)
            TripOutcome.Empty -> message = editFailed
            is TripOutcome.Failed -> message = if (outcome.proRequired) pro else editFailed
        }
        creation.consume()
    }
    fun submit(stay: TripSearchPlace?) {
        if (busy || !valid) return
        val call = creation.submission.stamp(
            CityCalls.createBlankTrip(
                name, countries, city.trim(), count, if (dated) startDate else null, stay,
                cover?.let { Base64.encodeToString(it, Base64.NO_WRAP) },
            ),
        )
        creation.start { backend.mutate<String>(call) }
    }
    val title = stringResource(if (stayStage) R.string.trip_stay else R.string.trip_setup_title)
    BackHandler(enabled = stayStage || busy) { if (!busy) stayStage = false }
    CityScaffold(title, { if (!busy) { if (stayStage) stayStage = false else navigator.back() } }) { padding ->
        if (stayStage) {
            StayStage(city.trim(), countries, busy, message, padding, ::submit)
            return@CityScaffold
        }
        LazyColumn(
            Modifier.fillMaxSize().padding(padding).testTag("blank_trip"),
            contentPadding = PaddingValues(20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            item {
                val image = remember(cover) { cover?.let { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() } }
                if (image != null) {
                    Image(
                        image, null, contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxWidth().height(150.dp).clip(RoundedCornerShape(16.dp)).clickable {
                            picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                        },
                    )
                } else {
                    OutlinedButton(
                        onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text(stringResource(R.string.trip_setup_cover)) }
                }
            }
            item {
                OutlinedTextField(
                    name, { name = BlankTrip.limitedName(it) }, Modifier.fillMaxWidth().testTag("trip_setup_name"),
                    label = { Text(stringResource(R.string.trip_name)) }, singleLine = true,
                )
            }
            item {
                SectionCard {
                    ListItem(
                        supportingContent = if (countries.isEmpty()) null else ({ Text(countries.joinToString(", ", transform = ::countryName)) }),
                        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
                        modifier = Modifier.clickable { choosing = true }.testTag("trip_setup_countries"),
                    ) { Text(stringResource(R.string.trip_setup_choose_countries)) }
                }
            }
            item {
                OutlinedTextField(city, { city = it }, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.trip_setup_base_city)) }, singleLine = true)
            }
            item {
                SectionCard {
                    ListItem(
                        trailingContent = { Switch(dated, { dated = it }) },
                        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
                    ) { Text(stringResource(R.string.trip_setup_use_dates)) }
                    if (dated) {
                        DateRow(stringResource(R.string.trip_start_date), startDate) { pickingStart = true }
                        DateRow(stringResource(R.string.trip_end_date), endDate) { pickingEnd = true }
                    } else {
                        Box(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) { DayStepper(days, 1..BlankTrip.MAX_DAYS, true) { days = it } }
                    }
                }
            }
            item {
                PrimaryButton(stringResource(R.string.trip_start), { message = null; stayStage = true }, Modifier.testTag("trip_setup_start"), enabled = valid && !decoding.loading)
            }
            item {
                TextButton(onClick = { navigator.openLink(BlankTrip.generationLink(city)) }, modifier = Modifier.fillMaxWidth()) {
                    Text(stringResource(R.string.trip_setup_generate))
                }
            }
            message?.let { item { Text(it, color = MaterialTheme.colorScheme.error) } }
        }
    }
    if (choosing) CountrySheet(countries, { choosing = false }) { countries = it }
    if (pickingStart) {
        DateDialog(startDate, LocalDate.now(), null, { pickingStart = false }) { date ->
            start = date.toString()
            val latest = date.plusDays(14)
            end = minOf(latest, maxOf(date, endDate)).toString()
            pickingStart = false
        }
    }
    if (pickingEnd) {
        DateDialog(endDate, startDate, startDate.plusDays(14), { pickingEnd = false }) {
            end = it.toString()
            pickingEnd = false
        }
    }
}

@Composable
private fun DateRow(label: String, date: LocalDate, pick: () -> Unit) {
    ListItem(
        trailingContent = { TextButton(onClick = pick) { Text(formatDate(date)) } },
        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
    ) { Text(label) }
}

@Composable
private fun StayStage(
    city: String,
    countries: List<String>,
    busy: Boolean,
    error: String?,
    padding: PaddingValues,
    submit: (TripSearchPlace?) -> Unit,
) {
    val backend = rememberCityBackend()
    var hotel by rememberSaveable { mutableStateOf("") }
    var hotels by remember { mutableStateOf<List<TripSearchPlace>>(emptyList()) }
    var message by remember { mutableStateOf<String?>(null) }
    var savedCenter by remember { mutableStateOf<LatLng?>(null) }
    var cityCenter by remember { mutableStateOf<LatLng?>(null) }
    var pinning by remember { mutableStateOf(false) }
    val empty = stringResource(R.string.trip_search_empty)
    val unavailable = stringResource(R.string.trip_search_unavailable)
    val retry = stringResource(R.string.city_retry_soon)
    LaunchedEffect(city) {
        if (city.isEmpty()) return@LaunchedEffect
        try {
            val saves = backend.watch<List<CitySave>>(CityCalls.citySaves(city)).first { it !is Loaded.Loading }.value.orEmpty()
            val points = CityPlace.pins(saves)
            if (points.isNotEmpty()) {
                savedCenter = LatLng(points.sumOf { it.lat } / points.size, points.sumOf { it.lng } / points.size)
            } else {
                val matches = backend.act<List<CityMatch>>(CityCalls.searchTripCities(city, backend.locale))
                matches.firstOrNull { it.locality.equals(city, ignoreCase = true) }?.location?.let { cityCenter = LatLng(it.lat, it.lng) }
            }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
        }
    }
    LaunchedEffect(hotel) {
        hotels = emptyList()
        message = null
        val query = hotel.trim()
        if (query.length < 2) return@LaunchedEffect
        delay(300)
        message = try {
            val match = backend.act<TripMatches>(CityCalls.tripStays(query, countries, city, backend.locale))
            hotels = match.places
            if (match.places.isEmpty()) (if (match.available) empty else unavailable) else null
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            retry
        }
    }
    val pinLabel = stringResource(R.string.trip_setup_map_pin)
    LazyColumn(
        Modifier.fillMaxSize().padding(padding).testTag("trip_stay"),
        contentPadding = PaddingValues(20.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item {
            OutlinedTextField(
                hotel, { hotel = it }, Modifier.fillMaxWidth(), enabled = !busy, singleLine = true,
                leadingIcon = { Icon(Icons.Filled.Search, null) },
                placeholder = { Text(stringResource(R.string.trip_setup_search_hotel)) },
            )
        }
        items(hotels) { place ->
            ListItem(
                supportingContent = place.area?.let { { Text(it) } },
                leadingContent = { Icon(Icons.Filled.Home, null) },
                modifier = Modifier.clickable(enabled = !busy) { submit(place) },
            ) { Text(place.name) }
        }
        (error ?: message)?.let { item { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) } }
        savedCenter?.let { center ->
            item {
                StayOption(stringResource(R.string.trip_setup_stay_near_saves), Icons.Filled.Place, !busy) {
                    submit(TripSearchPlace(city, center.latitude, center.longitude))
                }
            }
        }
        item { StayOption(stringResource(R.string.trip_setup_drop_pin), Icons.Filled.LocationOn, !busy) { pinning = true } }
        item {
            StayOption(stringResource(R.string.trip_setup_decide_later), Icons.Filled.Check, !busy, Modifier.testTag("trip_setup_decide_later")) { submit(null) }
        }
        if (busy) item { Loading() }
    }
    if (pinning) {
        PinSheet(savedCenter ?: cityCenter, { pinning = false }) { point ->
            pinning = false
            submit(TripSearchPlace(pinLabel, point.latitude, point.longitude))
        }
    }
}

@Composable
private fun StayOption(
    label: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    ListItem(
        leadingContent = { Icon(icon, null, tint = MaterialTheme.colorScheme.primary) },
        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
        modifier = modifier.clip(RoundedCornerShape(16.dp)).clickable(enabled = enabled, onClick = onClick),
    ) { Text(label) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PinSheet(center: LatLng?, dismiss: () -> Unit, choose: (LatLng) -> Unit) {
    var point by remember { mutableStateOf<LatLng?>(null) }
    val camera = rememberCameraPositionState { center?.let { position = CameraPosition.fromLatLngZoom(it, 12f) } }
    var moved by remember { mutableStateOf(false) }
    val reason = camera.cameraMoveStartedReason
    LaunchedEffect(reason) {
        if (reason == CameraMoveStartedReason.GESTURE || reason == CameraMoveStartedReason.API_ANIMATION) moved = true
    }
    LaunchedEffect(center) {
        if (center != null && point == null && !moved) {
            camera.position = CameraPosition.fromLatLngZoom(center, 12f)
        }
    }
    ModalBottomSheet(onDismissRequest = dismiss, sheetState = rememberBottomSheetState(SheetValue.Hidden, setOf(SheetValue.Hidden, SheetValue.Expanded), { true })) {
        Column(Modifier.navigationBarsPadding()) {
            Text(stringResource(R.string.trip_setup_drop_pin), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 20.dp))
            GoogleMap(
                modifier = Modifier.fillMaxWidth().height(380.dp).padding(16.dp).clip(RoundedCornerShape(16.dp)),
                cameraPositionState = camera,
                onMapClick = { point = it },
            ) {
                point?.let { Marker(state = remember(it) { MarkerState(it) }, title = stringResource(R.string.trip_setup_map_pin)) }
            }
            PrimaryButton(stringResource(R.string.trip_setup_use_pin), { point?.let(choose) }, Modifier.padding(16.dp), enabled = point != null)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
private fun CountrySheet(selected: List<String>, dismiss: () -> Unit, change: (List<String>) -> Unit) {
    var query by remember { mutableStateOf("") }
    val sorted = remember { BlankTrip.countryCodes.sortedBy { countryName(it).lowercase(Locale.getDefault()) } }
    ModalBottomSheet(onDismissRequest = dismiss, sheetState = rememberBottomSheetState(SheetValue.Hidden, setOf(SheetValue.Hidden, SheetValue.Expanded), { true })) {
        Column(Modifier.navigationBarsPadding().semantics { testTagsAsResourceId = true }) {
            Text(stringResource(R.string.trip_setup_countries), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 20.dp))
            OutlinedTextField(
                query, { query = it }, Modifier.fillMaxWidth().padding(16.dp).testTag("trip_country_search"), singleLine = true,
                leadingIcon = { Icon(Icons.Filled.Search, null) },
                placeholder = { Text(stringResource(R.string.trip_setup_search_countries)) },
            )
            LazyColumn {
                items(sorted.filter { query.isEmpty() || countryName(it).contains(query, ignoreCase = true) }, key = { it }) { code ->
                    val on = code in selected
                    ListItem(
                        trailingContent = if (on) ({ Icon(Icons.Filled.Check, null, tint = MaterialTheme.colorScheme.primary) }) else null,
                        modifier = Modifier.clickable {
                            change(if (on) selected - code else if (selected.size < BlankTrip.MAX_COUNTRIES) selected + code else selected)
                        }.testTag("trip_country_$code"),
                    ) { Text(countryName(code)) }
                }
            }
        }
    }
}

private fun countryName(code: String): String = Locale.Builder().setRegion(code).build().displayCountry.ifEmpty { code }

private fun coverData(context: Context, uri: Uri): ByteArray? {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val source = ImageDecoder.createSource(context.contentResolver, uri)
        val decoded = runCatching {
            ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                val scale = 640f / maxOf(info.size.width, info.size.height)
                if (scale < 1f) {
                    decoder.setTargetSize((info.size.width * scale).toInt().coerceAtLeast(1), (info.size.height * scale).toInt().coerceAtLeast(1))
                }
            }
        }.getOrNull() ?: return null
        return listOf(640, 400, 240).firstNotNullOfOrNull { jpeg(decoded, it) }
    }
    val orientation = runCatching {
        context.contentResolver.openInputStream(uri)?.use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }
    }.getOrNull() ?: ExifInterface.ORIENTATION_NORMAL
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    for (size in listOf(640, 400, 240)) {
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= size) sample *= 2
        val decoded = context.contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
        } ?: return null
        jpeg(oriented(decoded, orientation), size)?.let { return it }
    }
    return null
}

private fun oriented(bitmap: Bitmap, orientation: Int): Bitmap {
    val matrix = Matrix()
    when (orientation) {
        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
        ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(180f)
        ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.setScale(1f, -1f)
        ExifInterface.ORIENTATION_TRANSPOSE -> matrix.apply { setRotate(90f); postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(90f)
        ExifInterface.ORIENTATION_TRANSVERSE -> matrix.apply { setRotate(-90f); postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(-90f)
        else -> return bitmap
    }
    return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
}

private fun jpeg(decoded: Bitmap, size: Int): ByteArray? {
    val scale = size.toFloat() / maxOf(decoded.width, decoded.height)
    val scaled = if (scale < 1f) {
        Bitmap.createScaledBitmap(decoded, (decoded.width * scale).toInt().coerceAtLeast(1), (decoded.height * scale).toInt().coerceAtLeast(1), true)
    } else {
        decoded
    }
    val bytes = ByteArrayOutputStream().use { out ->
        scaled.compress(Bitmap.CompressFormat.JPEG, 68, out)
        out.toByteArray()
    }
    return bytes.takeIf { it.size <= 72_000 }
}

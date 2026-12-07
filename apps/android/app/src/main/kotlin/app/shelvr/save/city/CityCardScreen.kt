package app.shelvr.save.city

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import app.shelvr.kit.city.CityCalls
import app.shelvr.kit.city.CityPlace
import app.shelvr.kit.city.CitySave
import app.shelvr.kit.city.PlaceVisit
import app.shelvr.save.R
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private val Paper = Color(0xFFFFF2D1)
private val Ink = Color(0xFF1C1710)
private val Visited = Color(0xFFF08A24)

@Composable
fun CityCardScreen(city: String, navigator: CityNavigator) {
    val backend = rememberCityBackend()
    var attempt by remember { mutableIntStateOf(0) }
    val saves by backend.collect<List<CitySave>>(CityCalls.citySaves(city), city to attempt)
    val visits by backend.collect<List<PlaceVisit>>(CityCalls.visits(), attempt)
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val layer = rememberGraphicsLayer()
    val snackbar = remember { SnackbarHostState() }
    val failedMessage = stringResource(R.string.city_try_again)
    var sharing by remember { mutableStateOf(false) }
    CityScaffold(stringResource(R.string.city_card_share), navigator.back, snackbar) { padding ->
        val loadedSaves = saves
        val loadedVisits = visits
        when {
            loadedSaves is Loaded.Failed || loadedVisits is Loaded.Failed -> RetryBox({ attempt++ }, Modifier.padding(padding))
            loadedSaves !is Loaded.Ready || loadedVisits !is Loaded.Ready -> Loading(Modifier.padding(padding))
            else -> {
                val pins = remember(loadedSaves.value) { CityPlace.pins(loadedSaves.value) }
                val went = remember(pins, loadedVisits.value) { CityPlace.visited(loadedVisits.value, pins) }
                Column(
                    Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(20.dp),
                ) {
                    Column(
                        Modifier.width(320.dp).drawWithContent {
                            layer.record { this@drawWithContent.drawContent() }
                            drawLayer(layer)
                        },
                    ) { CityCard(city, pins, went) }
                    if (pins.isNotEmpty()) {
                        PrimaryButton(stringResource(R.string.city_share), {
                            sharing = true
                            scope.launch {
                                try {
                                    shareImage(context, city, layer.toImageBitmap().asAndroidBitmap())
                                } catch (error: CancellationException) {
                                    throw error
                                } catch (_: Exception) {
                                    snackbar.showSnackbar(failedMessage)
                                } finally {
                                    sharing = false
                                }
                            }
                        }, Modifier.testTag("city_card_share"), enabled = !sharing)
                    }
                }
            }
        }
    }
}

@Composable
private fun CityCard(city: String, pins: List<CityPlace>, went: Set<CityPlace>) {
    val mapLabel = stringResource(R.string.city_card_map_label, city)
    Column(
        Modifier.fillMaxWidth().aspectRatio(9f / 16f).clip(RoundedCornerShape(18.dp)).background(Paper).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text(stringResource(R.string.city_card_title, city), color = Ink, fontFamily = FontFamily.Serif, fontWeight = FontWeight.Bold, fontSize = 30.sp, lineHeight = 34.sp)
        Text(stringResource(R.string.city_ring_count, went.size, pins.size), color = Ink)
        LinearProgressIndicator(
            progress = { went.size.toFloat() / maxOf(1, pins.size) },
            color = Visited,
            trackColor = Ink.copy(alpha = 0.1f),
            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(4.dp)),
            drawStopIndicator = {},
        )
        Canvas(
            Modifier.fillMaxWidth().weight(1f).clip(RoundedCornerShape(12.dp)).background(Ink.copy(alpha = 0.06f))
                .semantics { contentDescription = mapLabel },
        ) {
            val points = CityPlace.cardPoints(pins, went, size.width.toDouble(), size.height.toDouble())
            val radius = 7.dp.toPx()
            for (point in points.reversed()) {
                val center = Offset(point.x.toFloat(), point.y.toFloat())
                drawCircle(if (point.pin in went) Visited else Color.White, radius, center)
                drawCircle(Ink, radius, center, style = Stroke(1.5.dp.toPx()))
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Legend(Color.White, stringResource(R.string.city_card_legend_saved))
            Spacer(Modifier.size(16.dp))
            Legend(Visited, stringResource(R.string.city_card_legend_visited))
        }
        Text(stringResource(R.string.city_card_footer), color = Ink, style = MaterialTheme.typography.titleMedium)
    }
}

@Composable
private fun Legend(color: Color, label: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Canvas(Modifier.size(12.dp).clip(CircleShape)) {
            drawCircle(color)
            drawCircle(Ink, style = Stroke(1.5.dp.toPx()))
        }
        Text(label, color = Ink, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(start = 6.dp))
    }
}

internal suspend fun shareImage(context: Context, city: String, bitmap: Bitmap) {
    val file = withContext(Dispatchers.IO) {
        val folder = File(context.cacheDir, "city-cards").apply { mkdirs() }
        val stale = System.currentTimeMillis() - 60 * 60 * 1000
        folder.listFiles()?.filter { it.lastModified() < stale }?.forEach { it.delete() }
        File(folder, "city-card-${System.currentTimeMillis()}.png").also { file -> file.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)) } }
    }
    val uri = FileProvider.getUriForFile(context, context.packageName + ".cityshare", file)
    val send = Intent(Intent.ACTION_SEND)
        .setType("image/png")
        .putExtra(Intent.EXTRA_STREAM, uri)
        .putExtra(Intent.EXTRA_TITLE, city)
        .apply { clipData = ClipData.newRawUri(null, uri) }
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    context.startActivity(Intent.createChooser(send, city))
}

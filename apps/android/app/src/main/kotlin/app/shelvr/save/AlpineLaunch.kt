package app.shelvr.save

import android.animation.ValueAnimator
import android.content.res.AssetManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathMeasure
import android.graphics.RectF
import android.graphics.Typeface
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas as ComposeCanvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.graphics.withSave
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.IOException
import java.time.LocalDate
import java.util.Locale
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

@Composable
internal fun AlpineLaunch(finish: () -> Unit) {
    val assets = LocalContext.current.assets
    val dark = darkTheme()
    val reduced = remember { !ValueAnimator.areAnimatorsEnabled() }
    val skip = stringResource(R.string.splash_skip)
    var art by remember(dark) { mutableStateOf<AlpineArt?>(null) }
    var time by remember(dark) { mutableFloatStateOf(if (reduced) 3.5f else 0f) }
    LaunchedEffect(dark) {
        val loaded = withContext(Dispatchers.IO) { loadArtwork(assets, dark) }
        if (loaded != null) {
            art = loaded
            if (reduced) {
                delay(400)
            } else {
                val start = withFrameNanos { it }
                while (time < 3.5f) {
                    time = withFrameNanos { (it - start) / 1_000_000_000f }
                }
            }
        }
        finish()
    }
    BackHandler(onBack = finish)
    Box(
        Modifier.fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .semantics { contentDescription = skip }
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = finish,
            ),
        contentAlignment = Alignment.Center,
    ) {
        val scene = art
        if (scene != null) {
            ComposeCanvas(Modifier.fillMaxSize()) {
                scene.draw(drawContext.canvas.nativeCanvas, size.width, size.height, time, reduced)
            }
            if (time < 2.05f) {
                Text(
                    stringResource(R.string.splash_mapCredit),
                    modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(8.dp),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

private fun loadArtwork(assets: AssetManager, dark: Boolean): AlpineArt? {
    val mode = if (dark) "night" else "day"
    fun image(name: String) = assets.open("$name-$mode.webp").use { BitmapFactory.decodeStream(it) }
    return try {
        val map = image("alpine-map") ?: return null
        val scene = image("alpine") ?: return null
        val font = Typeface.createFromAsset(assets, "BricolageGrotesque-DisplayBold.ttf")
        AlpineArt(map, scene, font, dark)
    } catch (_: IOException) {
        null
    } catch (_: RuntimeException) {
        null
    }
}

private fun smooth(value: Float): Float {
    val x = value.coerceIn(0f, 1f)
    return x * x * (3 - 2 * x)
}

private const val HONEY = 0xFFE6A23C.toInt()

private class AlpineArt(
    private val map: Bitmap,
    private val landscape: Bitmap,
    font: Typeface,
    private val dark: Boolean,
) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = font
        textSize = 214f
        letterSpacing = -0.028f
        textAlign = Paint.Align.CENTER
        color = if (dark) 0xFFF3EEE6.toInt() else 0xFF2B2418.toInt()
    }
    private val labelWidth = ink.measureText("shelvr")
    private val route = PathMeasure(Path().apply {
        moveTo(443f, 428f)
        cubicTo(740f, 340f, 783f, 580f, 652f, 678f)
        cubicTo(495f, 794f, 155f, 934f, 143f, 1133f)
        cubicTo(134f, 1290f, 329f, 1398f, 540f, 1351f)
    }, false)
    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeWidth = 5f
        color = HONEY
        pathEffect = DashPathEffect(floatArrayOf(10f, 17f), 0f)
    }
    private val season = currentSeason()
    private val segment = Path()
    private val shape = Path()
    private val bounds = RectF()
    private val plane = Path().apply {
        moveTo(40f, 0f)
        quadTo(40f, -5f, 32f, -6f)
        lineTo(10f, -6f)
        lineTo(-12f, -35f)
        lineTo(-20f, -35f)
        lineTo(-9f, -6f)
        lineTo(-29f, -5f)
        lineTo(-36f, -14f)
        lineTo(-40f, -14f)
        lineTo(-37f, 0f)
        lineTo(-40f, 14f)
        lineTo(-36f, 14f)
        lineTo(-29f, 5f)
        lineTo(-9f, 6f)
        lineTo(-20f, 35f)
        lineTo(-12f, 35f)
        lineTo(10f, 6f)
        lineTo(32f, 6f)
        quadTo(40f, 5f, 40f, 0f)
        close()
    }

    fun draw(canvas: Canvas, width: Float, height: Float, time: Float, reduced: Boolean) {
        val progress = smooth((time - 1.35f) / 1.06f)
        val mapAlpha = 1 - smooth((time - 1.65f) / 0.4f)
        if (mapAlpha > 0) {
            paint.alpha = (255 * mapAlpha).toInt()
            val fill = maxOf(width / map.width, height / map.height)
            val dx = (width - map.width * fill) / 2
            val dy = (height - map.height * fill) / 2
            bounds.set(dx, dy, width - dx, height - dy)
            canvas.drawBitmap(map, null, bounds, paint)
        }
        val scale = min(width / 852, height / 1846)
        canvas.withSave {
            translate((width - 852 * scale) / 2, (height - 1846 * scale) / 2)
            scale(scale, scale)
            if (progress < 1) {
                drawRoute(this, time, progress)
                name(this, 854 + 27 * progress, 600f, 1 - smooth(progress / 0.17f))
                photo(this, time, progress)
            }
            ticket(this, time, progress, reduced)
            name(this, 502 - 23 * progress, 410 + 215 * progress, smooth((progress - 0.58f) / 0.36f))
        }
    }

    private fun name(canvas: Canvas, y: Float, width: Float, alpha: Float) {
        if (alpha <= 0) return
        ink.alpha = (255 * alpha).toInt()
        canvas.withSave {
            translate(426f, y)
            scale(width / labelWidth, width / labelWidth)
            drawText("shelvr", 0f, -(ink.ascent() + ink.descent()) / 2, ink)
        }
    }

    private fun drawRoute(canvas: Canvas, time: Float, progress: Float) {
        segment.rewind()
        route.getSegment(0f, route.length * smooth((time - 0.13f) / 0.89f), segment, true)
        line.color = HONEY
        line.alpha = (255 * (1 - smooth(progress * 2))).toInt()
        canvas.withSave {
            clipOutRect(0f, 729f, 852f, 983f)
            drawPath(segment, line)
        }
    }

    private fun Canvas.land(value: Float) {
        val t = value.coerceIn(0f, 1f)
        val rest = (1 - t) * (1 - t) * (1 - t)
        translate(0f, -34 * rest)
        rotate(rest * 12.6f)
        val factor = 1 - 0.28f * rest + 0.04f * sin(PI.toFloat() * t)
        scale(factor, factor)
    }

    private fun photo(canvas: Canvas, time: Float, progress: Float) {
        if (time <= 0.76f || progress >= 0.47f) return
        val t = (time * 1.35f - 1.03f) / 0.48f
        val alpha = (255 * smooth(t * 3) * (1 - smooth((progress - 0.27f) / 0.2f))).toInt()
        canvas.withSave {
            translate(541f, 1336f)
            rotate(5f)
            land(t)
            paint.color = 0xFFFFFDF8.toInt()
            paint.alpha = alpha
            drawRoundRect(-202f, -135f, 202f, 135f, 8f, 8f, paint)
            clipRect(-188f, -121f, 188f, 107f)
            bounds.set(-188f, 107 - 376f * 1846 / 852, 188f, 107f)
            drawBitmap(landscape, null, bounds, paint)
        }
    }

    private fun ticket(canvas: Canvas, time: Float, progress: Float, reduced: Boolean) {
        val w = 220 + 242 * progress
        val h = 146 + 804 * progress
        val zoom = 408f / 852 + (1.012f - 408f / 852) * progress
        canvas.withSave {
            translate(300 + 126 * progress, 459 + 464 * progress)
            rotate(-8 * (1 - progress))
            land(time / 0.31f)
            shape.rewind()
            shape.fillType = Path.FillType.EVEN_ODD
            shape.addRoundRect(-w, -h, w, h, 22f, 22f, Path.Direction.CW)
            shape.addCircle(-w, 0f, 26f, Path.Direction.CW)
            shape.addCircle(w, 0f, 26f, Path.Direction.CW)
            clipRect(-w, -h, w, h)
            clipPath(shape)
            paint.color = if (dark) 0xFF60462F.toInt() else Color.WHITE
            paint.alpha = (255 * smooth(time / 0.105f)).toInt()
            drawRect(-w, -h, w, h, paint)
            translate(-426 * zoom, -488 + (488 - 923 * 1.012f) * progress)
            scale(zoom, zoom)
            clipRect(0f, 0f, 852f, 1846f)
            drawBitmap(landscape, null, bounds.apply { set(0f, 0f, 852f, 1846f) }, paint)
            if (!reduced) {
                particles(this, time)
                flight(this, time)
            }
        }
    }

    private fun particles(canvas: Canvas, time: Float) {
        repeat(season.count) { index ->
            val i = index.toFloat()
            val phase = i * 17.37f
            val radius = (sin(i * 7.1f) + 1) / 2
            val speed = if (season == Season.SUMMER) -42f else 132 + 57 * cos(i * 5.2f)
            val drift = if (season == Season.WINTER) 14f else 50f
            val x = (i * 393.42f + 2000 - time * 39 + drift * sin(time * 1.9f + phase)) % 1008 - 78
            val y = (i * 837.53f + 1385 + time * speed) % 1385
            val alpha = smooth((abs(y - 514) - 93) / 56) * smooth((1385 - y) / 185) * smooth(y / 130)
            if (x !in 0f..852f || alpha == 0f) return@repeat
            when (season) {
                Season.WINTER -> {
                    val r = (1.7f + 4.3f * radius * radius) * (if (dark) 0.86f else 1.48f)
                    if (!dark) {
                        paint.color = 0xFF55779F.toInt()
                        paint.alpha = (134 * alpha).toInt()
                        canvas.drawCircle(x, y, r * 1.32f, paint)
                    }
                    paint.color = Color.WHITE
                    paint.alpha = (215 * alpha).toInt()
                    canvas.drawCircle(x, y, r, paint)
                }
                Season.SUMMER -> {
                    paint.color = HONEY
                    paint.alpha = (alpha * (148 + 102 * sin(time * 4 + phase))).toInt()
                    canvas.drawCircle(x, y, 4f, paint)
                }
                Season.SPRING, Season.AUTUMN -> canvas.withSave {
                    translate(x, y)
                    rotate((phase + sin(time * 2.7f + phase)) * 57.3f)
                    val autumn = season == Season.AUTUMN
                    val size = (0.71f + radius) * (if (autumn) 1.36f else 1.02f)
                    scale(size * (0.36f + 0.64f * abs(cos(phase + time * 2))), size)
                    paint.color = when {
                        !autumn -> 0xFFEC8796.toInt()
                        index % 2 == 0 -> 0xFFCC5529.toInt()
                        else -> HONEY
                    }
                    paint.alpha = (255 * alpha).toInt()
                    shape.rewind()
                    shape.moveTo(0f, 12f)
                    shape.quadTo(-16f, 1f, -5f, -14f)
                    shape.quadTo(12f, -6f, 0f, 12f)
                    drawPath(shape, paint)
                }
            }
        }
    }

    private fun flight(canvas: Canvas, time: Float) {
        val fraction = ((time - 1.84f) / 1.58f).coerceIn(0f, 1f)
        if (fraction == 0f) return
        val alpha = smooth(fraction * 4)
        val end = (fraction - 0.07f).coerceAtLeast(0f)
        fun height(t: Float) = 346 - 258 * t + 153 * t * t
        segment.rewind()
        segment.moveTo(100f, 346f)
        segment.quadTo(100 + 301 * end, 346 - 129 * end, 100 + 602 * end, height(end))
        val tint = if (dark) HONEY else 0xFFC0361D.toInt()
        line.color = tint
        line.alpha = (145 * alpha).toInt()
        canvas.drawPath(segment, line)
        canvas.translate(100 + 602 * fraction, height(fraction))
        canvas.rotate(atan2(306 * fraction - 258, 602f) * 57.3f)
        paint.color = tint
        paint.alpha = (255 * alpha).toInt()
        canvas.drawPath(plane, paint)
    }
}

private enum class Season(val count: Int) {
    WINTER(153), SPRING(44), SUMMER(42), AUTUMN(29),
}

private fun currentSeason(): Season {
    val southern = setOf(
        "AR", "AU", "BO", "BR", "BW", "CL", "FJ", "LS", "MG", "MU", "MW", "MZ", "NA", "NC", "NZ",
        "PE", "PF", "PG", "PY", "RE", "SZ", "UY", "ZA", "ZM", "ZW",
    )
    val offset = if (Locale.getDefault().country in southern) 6 else 0
    return Season.entries[((LocalDate.now().monthValue + offset) % 12) / 3]
}

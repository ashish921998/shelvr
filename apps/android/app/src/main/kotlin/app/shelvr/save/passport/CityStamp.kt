package app.shelvr.save.passport

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.shelvr.kit.passport.ContourLoops
import app.shelvr.kit.passport.StampCity
import app.shelvr.kit.passport.StampShape

private val LIGHT_INKS = listOf(0xFFB3261E, 0xFF176B3A, 0xFF1F56B8, 0xFF6B3FB0, 0xFF095F63, 0xFF7D5100).map { Color(it) }
private val DARK_INKS = listOf(0xFFF08B80, 0xFF6FCF8C, 0xFF7FABF5, 0xFFB79AF2, 0xFF52CBD0, 0xFFE3B45A).map { Color(it) }

@Composable
fun stampInk(index: Int): Color {
    val inks = if (isSystemInDarkTheme()) DARK_INKS else LIGHT_INKS
    return inks[index % inks.size]
}

private fun outline(shape: StampShape, size: Size): Path {
    val k = size.width / 100f
    fun point(x: Float, y: Float) = Offset(x * k, y * k)
    return Path().apply {
        when (shape) {
            StampShape.CIRCLE -> addOval(Rect(point(5f, 5f), Size(90 * k, 90 * k)))
            StampShape.OCTAGON -> {
                val points = listOf(30f to 6f, 70f to 6f, 94f to 30f, 94f to 70f, 70f to 94f, 30f to 94f, 6f to 70f, 6f to 30f)
                moveTo(points[0].first * k, points[0].second * k)
                points.drop(1).forEach { (x, y) -> lineTo(x * k, y * k) }
                close()
            }
            StampShape.ARCH -> {
                moveTo(12 * k, 94 * k)
                lineTo(12 * k, 50 * k)
                arcTo(Rect(point(12f, 12f), Size(76 * k, 76 * k)), 180f, 180f, false)
                lineTo(88 * k, 94 * k)
                close()
            }
            StampShape.SHIELD -> {
                moveTo(12 * k, 8 * k)
                lineTo(88 * k, 8 * k)
                lineTo(88 * k, 52 * k)
                cubicTo(88 * k, 76 * k, 68 * k, 90 * k, 50 * k, 96 * k)
                cubicTo(32 * k, 90 * k, 12 * k, 76 * k, 12 * k, 52 * k)
                close()
            }
        }
    }
}

private val StampShape.sideInset: Float
    get() = when (this) {
        StampShape.CIRCLE -> 0.16f
        StampShape.OCTAGON -> 0.14f
        StampShape.ARCH, StampShape.SHIELD -> 0.22f
    }

@Composable
fun CityStamp(city: StampCity, size: Dp, tilt: Float = -6f, modifier: Modifier = Modifier) {
    val look = city.look
    val ink = stampInk(look.ink)
    val label = stringResource(PassportCopy.city(city.id))
    val scale = size.value / 100f
    Box(modifier.size(size).rotate(tilt).semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize()) {
            val path = outline(look.shape, this.size)
            drawPath(path, ink.copy(alpha = 0.08f))
            drawPath(path, ink, style = Stroke(width = 3 * this.size.width / 100, join = StrokeJoin.Round))
        }
        Canvas(Modifier.fillMaxSize().scale(0.84f)) {
            val unit = this.size.width / 100
            val dash = if (look.shape == StampShape.CIRCLE) PathEffect.dashPathEffect(floatArrayOf(3 * unit, 2.5f * unit)) else null
            drawPath(outline(look.shape, this.size), ink, style = Stroke(width = 1.6f * unit, join = StrokeJoin.Round, pathEffect = dash))
        }
        Column(
            Modifier.padding(
                start = size * look.shape.sideInset,
                end = size * look.shape.sideInset,
                top = size * 0.16f,
                bottom = size * if (look.shape == StampShape.SHIELD) 0.24f else 0.16f,
            ),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                label.uppercase(),
                color = ink,
                fontWeight = FontWeight.Bold,
                fontSize = (12 * scale).sp,
                lineHeight = (13 * scale).sp,
                letterSpacing = 1.sp,
                maxLines = 2,
                textAlign = TextAlign.Center,
            )
            if (size >= 72.dp) Text(city.country, color = ink, fontSize = (9 * scale).sp, letterSpacing = 2.sp)
        }
    }
}

@Composable
fun ContourPaper(seed: UInt, modifier: Modifier = Modifier) {
    val loops = remember(seed) { ContourLoops.loops(seed) }
    val color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.12f)
    Canvas(modifier) {
        val sx = size.width / 100
        val sy = size.height / 100
        for (loop in loops) {
            val path = Path()
            loop.forEachIndexed { index, point ->
                val x = point.x.toFloat() * sx
                val y = point.y.toFloat() * sy
                if (index == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            drawPath(path, color, style = Stroke(width = 1.dp.toPx()))
        }
    }
}

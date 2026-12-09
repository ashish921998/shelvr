package app.shelvr.save.map

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.shelvr.kit.map.MapPinEmoji
import app.shelvr.kit.map.MapPlace
import app.shelvr.kit.map.PlaceKind
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.clustering.ClusterItem

data class PlacePin(val place: MapPlace, val visited: Boolean, val compact: Boolean) : ClusterItem {
    override val position: LatLng get() = LatLng(place.lat, place.lng)

    override val title: String get() = place.name

    override val snippet: String? get() = null

    override val zIndex: Float get() = if (place.isSaved) 1f else 0f
}

object MapPinPalette {
    val ink = Color(0xFF2D2317)
    val paper = Color(0xFFFFF9EA)
    private val discoverPaper = Color(0xFFF5F8F7)
    private val discoverRim = Color(0xFF7D938C)

    fun color(kind: PlaceKind?): Color = Color(
        when (kind) {
            PlaceKind.FOOD -> 0xFFBB4B35
            PlaceKind.COFFEE -> 0xFF8F562A
            PlaceKind.DESSERT -> 0xFFAF4877
            PlaceKind.DRINKS -> 0xFF7652A7
            PlaceKind.ACTIVITIES -> 0xFF2F805D
            PlaceKind.SHOPPING -> 0xFF336C9F
            PlaceKind.STAY -> 0xFF555F9A
            PlaceKind.DATE_NIGHT -> 0xFFAA4860
            null -> 0xFFB47824
        },
    )

    fun accent(place: MapPlace): Color {
        val kind = MapPinEmoji.primaryKind(place)
        return if (kind == null && !place.isSaved) discoverRim else color(kind)
    }

    fun fill(saved: Boolean): Color = if (saved) paper else discoverPaper
}

@Composable
fun PlacePinView(pin: PlacePin) {
    val place = pin.place
    val saved = place.isSaved
    val accent = MapPinPalette.accent(place).let { if (saved) it else it.copy(alpha = 0.66f) }
    Box(Modifier.size(if (pin.compact) 15.dp else 36.dp), contentAlignment = Alignment.Center) {
        if (pin.compact) {
            val diameter = if (saved) 12.dp else 9.dp
            Box(Modifier.size(diameter).background(accent, CircleShape).border(1.5.dp, MapPinPalette.paper, CircleShape))
            if (pin.visited) VisitedCheck(Modifier.align(Alignment.Center), compact = true)
        } else {
            val diameter = if (saved) 31.dp else 24.dp
            Box(
                Modifier.size(diameter)
                    .shadow(3.dp, CircleShape, ambientColor = MapPinPalette.ink, spotColor = MapPinPalette.ink)
                    .background(MapPinPalette.fill(saved), CircleShape)
                    .border(if (saved) 1.5.dp else 1.dp, accent, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                val emoji = MapPinEmoji.of(place)
                if (emoji != null) {
                    Text(emoji, fontSize = if (saved) 16.sp else 12.sp, color = MapPinPalette.ink)
                } else {
                    Box(Modifier.size(8.dp).background(accent, CircleShape))
                }
            }
            if (pin.visited) VisitedCheck(Modifier.align(Alignment.TopEnd), compact = false)
        }
    }
}

@Composable
private fun VisitedCheck(modifier: Modifier, compact: Boolean) {
    Box(
        modifier.size(if (compact) 9.dp else 14.dp)
            .background(MapPinPalette.ink, CircleShape)
            .border(1.dp, MapPinPalette.paper, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Text("✓", fontSize = if (compact) 6.sp else 8.sp, fontWeight = FontWeight.Black, color = MapPinPalette.paper)
    }
}

@Composable
fun ClusterPinView(members: Collection<PlacePin>, compact: Boolean) {
    val ordered = members.sortedWith(compareBy<PlacePin>({ !it.place.isSaved }, { it.place.id })).take(2)
    val front = ordered.firstOrNull()?.let { MapPinPalette.accent(it.place) } ?: MapPinPalette.color(null)
    val rear = ordered.lastOrNull()?.let { MapPinPalette.accent(it.place) } ?: front
    val frontSize = if (compact) 15.dp else 20.dp
    val rearSize = if (compact) 13.dp else 17.dp
    val offset = if (compact) 4.dp else 5.dp
    Box(Modifier.size(frontSize + offset * 2 + 2.dp), contentAlignment = Alignment.Center) {
        Box(
            Modifier.offset(-offset, -offset * 0.75f).size(rearSize)
                .background(rear, CircleShape)
                .border(1.5.dp, MapPinPalette.paper, CircleShape),
        )
        Box(
            Modifier.offset(offset, offset * 0.75f).size(frontSize)
                .shadow(3.dp, CircleShape)
                .background(front, CircleShape)
                .border(1.5.dp, MapPinPalette.paper, CircleShape),
        )
    }
}

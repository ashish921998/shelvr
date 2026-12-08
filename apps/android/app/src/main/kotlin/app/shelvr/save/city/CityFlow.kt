package app.shelvr.save.city

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.core.net.toUri
import androidx.lifecycle.viewmodel.navigation3.rememberViewModelStoreNavEntryDecorator
import androidx.navigation3.runtime.NavEntry
import androidx.navigation3.runtime.rememberSaveableStateHolderNavEntryDecorator
import androidx.navigation3.ui.NavDisplay
import app.shelvr.kit.city.EntryStack
import app.shelvr.kit.city.PlanDay
import app.shelvr.kit.city.PlanLink
import java.math.BigDecimal
import kotlinx.serialization.json.Json

private val stackSaver = Saver<EntryStack<CityRoute>, String>(
    save = { Json.encodeToString(it) },
    restore = { Json.decodeFromString<EntryStack<CityRoute>>(it) },
)

class CityNavigator(private val push: (CityRoute) -> Unit, private val replace: (CityRoute) -> Unit, val back: () -> Unit) {
    fun open(route: CityRoute) = push(route)

    fun swap(route: CityRoute) = replace(route)

    fun openLink(link: String, replacing: Boolean = false): Boolean {
        val route = PlanLink.parse(link)?.let(CityRoute::from) ?: return false
        if (replacing) replace(route) else push(route)
        return true
    }
}

@Composable
fun CityFlow(start: CityRoute, onExit: () -> Unit, openOther: ((String) -> Unit)? = null) {
    var stack by rememberSaveable(stateSaver = stackSaver) { mutableStateOf(EntryStack.start(start)) }
    fun navigator(entry: Long) = CityNavigator(
        push = { route -> stack.push(entry, route)?.let { stack = it } },
        replace = { route -> stack.replace(entry, route)?.let { stack = it } },
        back = {
            val popped = stack.pop(entry)
            when {
                popped == null -> Unit
                popped.entries.isEmpty() -> onExit()
                else -> stack = popped
            }
        },
    )
    NavDisplay(
        backStack = stack.entries,
        onBack = { navigator(stack.top.id).back() },
        entryDecorators = listOf(
            rememberSaveableStateHolderNavEntryDecorator(),
            rememberViewModelStoreNavEntryDecorator(),
        ),
        entryProvider = { entry ->
            NavEntry(entry, contentKey = entry.id) { CityDestination(entry.route, navigator(entry.id), openOther) }
        },
    )
}

@Composable
private fun CityDestination(route: CityRoute, navigator: CityNavigator, openOther: ((String) -> Unit)?) {
    when (route) {
        is CityRoute.Cities -> CitiesScreen(navigator, route.pick, route.listId, route.date)
        is CityRoute.Calendar -> CalendarScreen(route.city, navigator, openOther)
        is CityRoute.City -> CityScreen(route.name, navigator, openOther)
        is CityRoute.Card -> CityCardScreen(route.city, navigator)
        is CityRoute.GoOut -> GoOutScreen(route.city, route.listId, route.from, navigator)
        is CityRoute.DatePlan -> DatePlanScreen(route.city, route.listId, route.date?.let { PlanDay.parse(it) }, navigator)
        is CityRoute.NewTrip -> NewTripScreen(route.city, route.listId, navigator)
        is CityRoute.BlankTrip -> BlankTripScreen(route.city, navigator)
        is CityRoute.Trip -> TripScreen(route.id, route.sharedOnly, navigator)
        is CityRoute.AddStop -> AddStopScreen(route.tripId, route.day, navigator)
    }
}

fun openInMaps(context: Context, name: String, lat: Double, lng: Double) {
    val point = "${BigDecimal.valueOf(lat).toPlainString()},${BigDecimal.valueOf(lng).toPlainString()}"
    val uri = "geo:$point?q=$point(${PlanLink.encode(name)})".toUri()
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, uri))
    } catch (_: ActivityNotFoundException) {
        context.startActivity(Intent(Intent.ACTION_VIEW, "https://www.google.com/maps/search/?api=1&query=$point".toUri()))
    }
}

fun shareText(context: Context, text: String) {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
    context.startActivity(Intent.createChooser(send, null))
}

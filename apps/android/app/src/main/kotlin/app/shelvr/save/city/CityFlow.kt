package app.shelvr.save.city

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.core.net.toUri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import app.shelvr.kit.city.EntryStack
import app.shelvr.kit.city.PlanLink
import java.math.BigDecimal
import java.util.UUID
import kotlinx.serialization.json.Json

private val stackSaver = Saver<EntryStack<CityRoute>, String>(
    save = { Json.encodeToString(it) },
    restore = { Json.decodeFromString<EntryStack<CityRoute>>(it) },
)

class CityNavigator(private val push: (CityRoute) -> Unit, private val replace: (CityRoute) -> Unit, val back: () -> Unit) {
    fun open(route: CityRoute) = push(route)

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
    val screens = rememberSaveableStateHolder()
    val flowKey = rememberSaveable { UUID.randomUUID().toString() }
    val stores = viewModel<CityStores>(key = "city-flow-$flowKey")
    val activity = LocalActivity.current
    var kept by remember { mutableStateOf(setOf<Long>()) }
    LaunchedEffect(stack) {
        val live = stack.entries.map { it.id }.toSet()
        (kept - live).forEach(screens::removeState)
        kept = live
        stores.keepOnly(live)
    }
    DisposableEffect(stores) {
        onDispose { if (activity?.isChangingConfigurations != true) stores.keepOnly(emptySet()) }
    }
    BackHandler { navigator(stack.top.id).back() }
    AnimatedContent(
        targetState = stack,
        transitionSpec = {
            val forward = targetState.entries.size >= initialState.entries.size
            val sign = if (forward) 1 else -1
            (slideInHorizontally(tween(300)) { sign * it / 4 } + fadeIn(tween(300)))
                .togetherWith(slideOutHorizontally(tween(300)) { -sign * it / 4 } + fadeOut(tween(200)))
        },
        contentKey = { it.top.id },
        label = "city",
    ) { current ->
        val entry = current.top
        screens.SaveableStateProvider(entry.id) {
            CompositionLocalProvider(LocalViewModelStoreOwner provides stores.owner(entry.id)) {
                CityDestination(entry.route, navigator(entry.id), openOther)
            }
        }
    }
}

class CityStores : ViewModel() {
    private val owners = mutableMapOf<Long, ViewModelStoreOwner>()
    private val retired = mutableSetOf<Long>()

    fun owner(entry: Long): ViewModelStoreOwner =
        if (entry in retired) storeOwner() else owners.getOrPut(entry, ::storeOwner)

    fun keepOnly(live: Set<Long>) {
        val gone = owners.keys - live
        retired += gone
        gone.forEach { owners.remove(it)?.viewModelStore?.clear() }
    }

    private fun storeOwner(): ViewModelStoreOwner {
        val store = ViewModelStore()
        return object : ViewModelStoreOwner {
            override val viewModelStore = store
        }
    }

    override fun onCleared() = keepOnly(emptySet())
}

@Composable
private fun CityDestination(route: CityRoute, navigator: CityNavigator, openOther: ((String) -> Unit)?) {
    when (route) {
        CityRoute.Cities -> CitiesScreen(navigator)
        CityRoute.TripCities -> CitiesScreen(navigator, trip = true)
        is CityRoute.City -> CityScreen(route.name, navigator, openOther)
        is CityRoute.Card -> CityCardScreen(route.city, navigator)
        is CityRoute.GoOut -> GoOutScreen(route.city, route.listId, navigator)
        is CityRoute.DatePlan -> DatePlanScreen(route.city, route.listId, navigator)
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

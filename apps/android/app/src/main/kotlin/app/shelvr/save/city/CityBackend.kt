package app.shelvr.save.city

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import app.shelvr.kit.Backend
import app.shelvr.kit.city.ConvexCall
import app.shelvr.kit.city.PlanFailure
import app.shelvr.save.ShelvrApplication
import dev.convex.android.ConvexClientWithAuth
import dev.convex.android.ConvexError
import java.util.Locale
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.serialization.json.JsonElement

class CityBackend(val client: ConvexClientWithAuth<String>, private val state: StateFlow<Backend.State>) {
    val locale: String get() = Locale.getDefault().toLanguageTag()
    val userId: String? get() = (state.value as? Backend.State.SignedIn)?.userId
}

sealed interface Loaded<out T> {
    data object Loading : Loaded<Nothing>

    data class Ready<T>(val value: T) : Loaded<T>

    data class Failed(val error: Throwable) : Loaded<Nothing>
}

val <T> Loaded<T>.value: T? get() = (this as? Loaded.Ready<T>)?.value

inline fun <reified T> CityBackend.watch(call: ConvexCall): Flow<Loaded<T>> =
    client.subscribe<T>(call.name, call.args)
        .map { result -> result.fold({ Loaded.Ready(it) }, { Loaded.Failed(it) }) }
        .onStart { emit(Loaded.Loading) }

suspend inline fun <reified T> CityBackend.mutate(call: ConvexCall): T = client.mutation<T>(call.name, call.args)

suspend fun CityBackend.perform(call: ConvexCall) {
    client.mutation<JsonElement?>(call.name, call.args)
}

suspend inline fun <reified T> CityBackend.act(call: ConvexCall): T = client.action<T>(call.name, call.args)

fun Throwable.isProRequired(): Boolean = this is ConvexError && PlanFailure.isProRequired(data)

fun Throwable.planningFailure(): String = PlanFailure.reason((this as? ConvexError)?.data)

@Composable
fun rememberCityBackend(): CityBackend {
    val context = LocalContext.current.applicationContext
    return remember(context) { cityBackend(context) }
}

fun cityBackend(context: Context): CityBackend {
    val app = context.applicationContext as ShelvrApplication
    return CityBackend(app.client, app.backend.state)
}

@Composable
inline fun <reified T> CityBackend.collect(call: ConvexCall, key: Any? = call): State<Loaded<T>> {
    val flow = remember(key) { watch<T>(call) }
    return flow.collectAsState(Loaded.Loading)
}

fun <T, R> Loaded<T>.map(transform: (T) -> R): Loaded<R> = when (this) {
    Loaded.Loading -> Loaded.Loading
    is Loaded.Failed -> this
    is Loaded.Ready -> Loaded.Ready(transform(value))
}

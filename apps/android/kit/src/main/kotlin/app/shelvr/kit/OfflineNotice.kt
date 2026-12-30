package app.shelvr.kit

import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.transformLatest

private enum class Reach { ONLINE, CONNECTING, NO_NETWORK }

@OptIn(ExperimentalCoroutinesApi::class)
fun offlineNotice(signedIn: Flow<Boolean>, network: Flow<Boolean>, connected: Flow<Boolean>): Flow<Boolean> =
    combine(signedIn, network, connected) { account, reachable, live ->
        when {
            !account || (reachable && live) -> Reach.ONLINE
            reachable -> Reach.CONNECTING
            else -> Reach.NO_NETWORK
        }
    }.distinctUntilChanged().transformLatest { reach ->
        if (reach == Reach.CONNECTING) delay(5.seconds)
        emit(reach != Reach.ONLINE)
    }.distinctUntilChanged()

package app.shelvr.save

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.conflate

fun Context.networkAvailability(): Flow<Boolean> = callbackFlow {
    val connectivity = getSystemService(ConnectivityManager::class.java)
    val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            trySend(true)
        }

        override fun onLost(network: Network) {
            trySend(false)
        }
    }
    trySend(connectivity.activeNetwork != null)
    val watching = runCatching { connectivity.registerDefaultNetworkCallback(callback) }.isSuccess
    if (!watching) trySend(true)
    awaitClose { if (watching) connectivity.unregisterNetworkCallback(callback) }
}.conflate()

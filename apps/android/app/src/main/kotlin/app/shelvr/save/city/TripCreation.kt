package app.shelvr.save.city

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

sealed interface TripOutcome {
    data class Created(val id: String) : TripOutcome
    data object Empty : TripOutcome
    data class Failed(val proRequired: Boolean) : TripOutcome
}

class TripCreation : ViewModel() {
    var running by mutableStateOf(false)
        private set
    var outcome by mutableStateOf<TripOutcome?>(null)
        private set

    fun start(work: suspend () -> String?) {
        if (running) return
        running = true
        outcome = null
        viewModelScope.launch {
            outcome = try {
                work()?.let { TripOutcome.Created(it) } ?: TripOutcome.Empty
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                TripOutcome.Failed(error.isProRequired())
            } finally {
                running = false
            }
        }
    }

    fun consume() {
        outcome = null
    }
}

@Composable
fun rememberTripCreation(): TripCreation {
    val key = rememberSaveable { UUID.randomUUID().toString() }
    return viewModel(key = "trip-creation-$key")
}

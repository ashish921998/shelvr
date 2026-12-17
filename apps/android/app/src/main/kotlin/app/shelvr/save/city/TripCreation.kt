package app.shelvr.save.city

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import app.shelvr.kit.city.ConvexCall
import app.shelvr.kit.city.TripSubmission
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

sealed interface TripOutcome {
    data class Created(val id: String) : TripOutcome
    data object Empty : TripOutcome
    data class Failed(val proRequired: Boolean) : TripOutcome
}

class TripCreation : ViewModel() {
    private val submission = TripSubmission()
    var running by mutableStateOf(false)
        private set
    var outcome by mutableStateOf<TripOutcome?>(null)
        private set

    fun start(call: ConvexCall, send: suspend (ConvexCall) -> String?) {
        if (running) return
        val sent = submission.tag(call)
        running = true
        outcome = null
        viewModelScope.launch {
            outcome = try {
                send(sent)?.let { TripOutcome.Created(it) } ?: TripOutcome.Empty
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
fun rememberTripCreation(): TripCreation = viewModel()

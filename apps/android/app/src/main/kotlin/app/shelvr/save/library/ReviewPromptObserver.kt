package app.shelvr.save.library

import android.content.Context
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.core.content.edit
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import app.shelvr.kit.library.ReviewPrompt
import app.shelvr.save.platform.Analytics
import com.google.android.gms.tasks.Task
import com.google.android.play.core.review.ReviewManagerFactory
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ReviewPromptObserver(ready: Boolean) {
    val context = LocalContext.current
    val activity = LocalActivity.current
    val library = activityLibrary()
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val keyboard = WindowInsets.isImeVisible
    val focused = LocalWindowInfo.current.isWindowFocused
    val eligible = ready && !keyboard && focused && activity != null && lifecycle.isAtLeast(Lifecycle.State.RESUMED)
    val stillEligible by rememberUpdatedState(eligible)
    LaunchedEffect(eligible) {
        if (!eligible) return@LaunchedEffect
        val (preferences, prompted) = withContext(Dispatchers.IO) {
            val stored = context.applicationContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            stored to stored.getBoolean(PROMPTED, false)
        }
        if (prompted) return@LaunchedEffect
        try {
            val count = library.repository.page(null)
                .mapNotNull { result -> result.getOrNull()?.let { ReviewPrompt.readyCount(it.page) } }
                .first()
            delay(ReviewPrompt.SETTLE_MILLIS)
            if (!stillEligible) return@LaunchedEffect
            val manager = ReviewManagerFactory.create(context)
            val review = manager.requestReviewFlow().outcome()
            if (!stillEligible) return@LaunchedEffect
            withContext(Dispatchers.IO) { preferences.edit(commit = true) { putBoolean(PROMPTED, true) } }
            Analytics.capture("review_prompted", mapOf("ready_count" to count))
            manager.launchReviewFlow(activity, review).outcome()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
        }
    }
}

private suspend fun <T> Task<T>.outcome(): T = suspendCancellableCoroutine { waiting ->
    addOnCompleteListener { done ->
        if (done.isSuccessful) waiting.resume(done.result) else waiting.resumeWithException(done.exception ?: IllegalStateException("review_cancelled"))
    }
}

private const val PREFERENCES = "review-prompt"
private const val PROMPTED = "prompted"

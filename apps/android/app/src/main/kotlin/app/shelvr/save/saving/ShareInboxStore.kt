package app.shelvr.save.saving

import android.content.Context
import android.os.StrictMode
import android.widget.Toast
import app.shelvr.kit.Backend
import app.shelvr.kit.saving.IncomingShare
import app.shelvr.kit.saving.ShareAccount
import app.shelvr.kit.saving.ShareInbox
import app.shelvr.save.BuildConfig
import app.shelvr.save.R
import app.shelvr.save.ShelvrApplication
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

object ShareInboxStore {
    private const val DROP_NEXT_RESPONSE = "drop-next-save-response"
    private const val OWNER_CHECKS = 40
    private const val OWNER_CHECK_INTERVAL_MS = 250L
    private val wakes = MutableSharedFlow<Unit>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    private val work = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

    val published: SharedFlow<Unit> = wakes

    fun inbox(context: Context): ShareInbox = ShareInbox(File(context.noBackupFilesDir, "share-inbox"))

    fun debugFault(context: Context): () -> Boolean = {
        BuildConfig.DEBUG && File(context.noBackupFilesDir, DROP_NEXT_RESPONSE).delete()
    }

    fun wake() {
        wakes.tryEmit(Unit)
    }

    fun receive(context: Context, share: IncomingShare) {
        if (!share.isShare || !share.withinBounds) return
        val app = context.applicationContext as ShelvrApplication
        val session = app.backend.sessions.value
        val received = when (val state = app.backend.state.value) {
            is Backend.State.SignedIn -> ShareAccount(state.userId, session)
            Backend.State.SignedOut -> ShareAccount(null, session)
            else -> StrictMode.allowThreadDiskReads().let { policy ->
                try { ShareAccount(inbox(app).activeOwner, session) } finally { StrictMode.setThreadPolicy(policy) }
            }
        }
        work.launch {
            val refusal = runCatching { queue(app, share, received) }.getOrElse { R.string.share_notQueued to Toast.LENGTH_LONG } ?: return@launch
            withContext(Dispatchers.Main) { Toast.makeText(app, refusal.first, refusal.second).show() }
        }
    }

    private suspend fun queue(app: ShelvrApplication, share: IncomingShare, received: ShareAccount): Pair<Int, Int>? {
        val payloads = share.payloads()
        if (payloads.isEmpty()) return R.string.share_empty to Toast.LENGTH_SHORT
        inbox(app).queueForAccount(payloads, received, { account(app.backend) }, OWNER_CHECKS) { delay(OWNER_CHECK_INTERVAL_MS) }
        wake()
        return null
    }

    private fun account(backend: Backend): ShareAccount? = when (val state = backend.state.value) {
        is Backend.State.SignedIn -> ShareAccount(state.userId, backend.sessions.value)
        Backend.State.SignedOut -> ShareAccount(null, backend.sessions.value)
        else -> null
    }
}

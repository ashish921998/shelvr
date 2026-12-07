package app.shelvr.save.saving

import android.content.Context
import android.os.StrictMode
import android.widget.Toast
import app.shelvr.kit.Backend
import app.shelvr.kit.saving.IncomingShare
import app.shelvr.kit.saving.ShareInbox
import app.shelvr.kit.saving.ShareInboxException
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
        val owner = when (val state = app.backend.state.value) {
            is Backend.State.SignedIn -> state.userId
            Backend.State.SignedOut -> null
            else -> StrictMode.allowThreadDiskReads().let { policy ->
                try { inbox(app).activeOwner } finally { StrictMode.setThreadPolicy(policy) }
            }
        }
        work.launch {
            val refusal = runCatching { queue(app, share, owner) }.getOrElse { R.string.share_notQueued to Toast.LENGTH_LONG } ?: return@launch
            withContext(Dispatchers.Main) { Toast.makeText(app, refusal.first, refusal.second).show() }
        }
    }

    private suspend fun queue(app: ShelvrApplication, share: IncomingShare, owner: String?): Pair<Int, Int>? {
        val payloads = share.payloads()
        if (payloads.isEmpty()) return R.string.share_empty to Toast.LENGTH_SHORT
        repeat(OWNER_CHECKS) {
            val queued = runCatching { inbox(app).queue(payloads, owner) }
            if (queued.isSuccess) {
                wake()
                return null
            }
            if (queued.exceptionOrNull() !is ShareInboxException.OwnerChanged || !stillSignedInAs(app.backend, owner)) {
                return R.string.share_notQueued to Toast.LENGTH_LONG
            }
            delay(OWNER_CHECK_INTERVAL_MS)
        }
        return R.string.share_notQueued to Toast.LENGTH_LONG
    }

    private fun stillSignedInAs(backend: Backend, owner: String?): Boolean = when (val state = backend.state.value) {
        is Backend.State.SignedIn -> state.userId == owner
        Backend.State.SignedOut -> owner == null
        else -> false
    }
}

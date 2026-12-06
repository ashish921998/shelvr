package app.shelvr.save.saving

import android.content.Context
import android.widget.Toast
import app.shelvr.kit.saving.IncomingShare
import app.shelvr.kit.saving.ShareInbox
import app.shelvr.save.BuildConfig
import app.shelvr.save.R
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

object ShareInboxStore {
    private const val DROP_NEXT_RESPONSE = "drop-next-save-response"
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
        val app = context.applicationContext
        work.launch {
            val refusal = runCatching { queue(app, share) }.getOrElse { R.string.share_not_queued to Toast.LENGTH_LONG } ?: return@launch
            withContext(Dispatchers.Main) { Toast.makeText(app, refusal.first, refusal.second).show() }
        }
    }

    private fun queue(context: Context, share: IncomingShare): Pair<Int, Int>? {
        val payloads = share.payloads()
        if (payloads.isEmpty()) return R.string.share_empty to Toast.LENGTH_SHORT
        val inbox = inbox(context)
        val published = runCatching { inbox.queue(payloads, inbox.activeOwner) }
        if (published.isFailure) return R.string.share_not_queued to Toast.LENGTH_LONG
        wake()
        return null
    }
}

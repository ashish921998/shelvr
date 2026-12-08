package app.shelvr.save.saving

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.widget.Toast
import app.shelvr.kit.saving.IncomingShare
import app.shelvr.kit.saving.ShareInbox
import app.shelvr.kit.saving.ShareInboxException
import app.shelvr.save.BuildConfig
import app.shelvr.save.R
import app.shelvr.save.pro.MAX_PHOTO_INPUT_BYTES
import java.io.File
import java.io.IOException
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

    fun receive(context: Context, share: IncomingShare, streams: List<Uri>, type: String?, done: () -> Unit) {
        if (!share.isShare || !share.withinBounds) return done()
        val app = context.applicationContext
        work.launch {
            val refusal = runCatching { queue(app, share, streams, type) }.getOrElse { R.string.share_notQueued to Toast.LENGTH_LONG }
            withContext(Dispatchers.Main) {
                refusal?.let { Toast.makeText(app, it.first, it.second).show() }
                done()
            }
        }
    }

    private fun images(context: Context, streams: List<Uri>, type: String?): List<Uri> = streams.filter { uri ->
        uri.scheme == ContentResolver.SCHEME_CONTENT && uri.authority?.startsWith(context.packageName) != true &&
            (runCatching { context.contentResolver.getType(uri) }.getOrNull() ?: type)?.startsWith("image/") == true
    }

    private fun copy(context: Context, uri: Uri, file: File) {
        val input = context.contentResolver.openInputStream(uri) ?: throw IOException("image unavailable")
        input.use { source ->
            file.outputStream().use { target ->
                val buffer = ByteArray(64 * 1024)
                var total = 0L
                while (total <= MAX_PHOTO_INPUT_BYTES) {
                    val read = source.read(buffer)
                    if (read < 0) break
                    target.write(buffer, 0, read)
                    total += read
                }
            }
        }
    }

    private fun queue(context: Context, share: IncomingShare, streams: List<Uri>, type: String?): Pair<Int, Int>? {
        val payloads = share.payloads()
        if (payloads.isEmpty() && streams.isEmpty()) return R.string.share_empty to Toast.LENGTH_SHORT
        val inbox = inbox(context)
        val published = runCatching {
            inbox.queue(payloads, inbox.activeOwner) { stage ->
                images(context, streams, type).map { uri -> inbox.newImage(stage).also { (file, _) -> copy(context, uri, file) }.second }
            }
        }
        when (published.exceptionOrNull()) {
            null -> Unit
            is ShareInboxException.NothingToSave -> return R.string.share_empty to Toast.LENGTH_SHORT
            else -> return R.string.share_notQueued to Toast.LENGTH_LONG
        }
        wake()
        return null
    }
}

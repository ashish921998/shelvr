package app.shelvr.save.saving

import android.content.ContentResolver
import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.CancellationSignal
import android.widget.Toast
import app.shelvr.kit.saving.IncomingShare
import app.shelvr.kit.saving.InboxBudget
import app.shelvr.kit.saving.ShareInbox
import app.shelvr.kit.saving.ShareInboxException
import app.shelvr.kit.saving.StallGuard
import app.shelvr.save.BuildConfig
import app.shelvr.save.R
import app.shelvr.save.platform.copy
import app.shelvr.save.pro.MAX_PHOTO_INPUT_BYTES
import java.io.Closeable
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

object ShareInboxStore {
    private const val DROP_NEXT_RESPONSE = "drop-next-save-response"
    private const val INBOX_BYTE_LIMIT = 256L * 1024 * 1024
    private const val PROVIDER_STALL_MS = 20_000L
    private const val SHARE_BASE_MS = 60_000L
    private const val SHARE_PER_STREAM_MS = 30_000L
    private const val DECODE_CHECK_PIXELS = 256
    private val wakes = MutableSharedFlow<Unit>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    private val work = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val main = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val captures = ConcurrentHashMap<UUID, Job>()
    private val providerThreads = Executors.newCachedThreadPool { task -> Thread(task, "share-provider").apply { isDaemon = true } }
    private val providers = StallGuard(
        CoroutineScope(SupervisorJob() + providerThreads.asCoroutineDispatcher()),
        PROVIDER_STALL_MS,
        maxCallsPerKey = 4,
        maxCalls = 16,
    )
    private val budgets = ConcurrentHashMap<File, InboxBudget>()

    val published: SharedFlow<Unit> = wakes

    fun inbox(context: Context): ShareInbox = ShareInbox(File(context.noBackupFilesDir, "share-inbox"))

    fun debugFault(context: Context): () -> Boolean = {
        BuildConfig.DEBUG && File(context.noBackupFilesDir, DROP_NEXT_RESPONSE).delete()
    }

    fun wake() {
        wakes.tryEmit(Unit)
    }

    fun receive(context: Context, id: UUID, owner: String?, share: IncomingShare, streams: List<Uri>, type: String?, done: () -> Unit) {
        if (!share.isShare || !share.withinBounds) return done()
        val app = context.applicationContext
        val capture = captures.computeIfAbsent(id) {
            work.launch {
                val refusal = runCatching { queue(app, id, owner, share, streams, type) }
                    .getOrElse { app.getString(R.string.share_notQueued) to Toast.LENGTH_LONG }
                withContext(Dispatchers.Main) { refusal?.let { Toast.makeText(app, it.first, it.second).show() } }
            }
        }
        main.launch {
            capture.join()
            done()
            captures.remove(id, capture)
        }
    }

    private suspend fun queue(context: Context, id: UUID, owner: String?, share: IncomingShare, streams: List<Uri>, type: String?): Pair<String, Int>? {
        val payloads = share.payloads()
        if (payloads.isEmpty() && streams.isEmpty()) return context.getString(R.string.share_empty) to Toast.LENGTH_SHORT
        val inbox = inbox(context)
        val stage = try {
            inbox.stage(owner, id)
        } catch (_: ShareInboxException.AlreadyQueued) {
            return null
        }
        var skipped = 0
        var kept = 0L
        val lease = if (streams.isEmpty()) null else budgets.computeIfAbsent(inbox.directory) { InboxBudget(it, INBOX_BYTE_LIMIT) }.open(stage)
        try {
            val deadline = providers.deadline(SHARE_BASE_MS + SHARE_PER_STREAM_MS * streams.size)
            val images = if (lease == null) emptyList() else streams.mapNotNull { uri ->
                if (!runCatching { isImage(context, uri, deadline) }.getOrDefault(false)) {
                    if (type?.startsWith("image/") == true) skipped += 1
                    return@mapNotNull null
                }
                val (file, payload) = inbox.newImage(stage)
                runCatching { copyImage(context, uri, file, lease, deadline).also { if (!decodes(file)) throw IOException("not an image") } }.fold(
                    onSuccess = { size -> kept += size; payload },
                    onFailure = { file.delete(); skipped += 1; null },
                )
            }
            inbox.publish(payloads + images, stage)
        } catch (error: Exception) {
            stage.deleteRecursively()
            kept = 0
            if (error is ShareInboxException.NothingToSave) {
                return if (skipped == 0) context.getString(R.string.share_empty) to Toast.LENGTH_SHORT else context.copy(R.plurals.share_failureCount, skipped) to Toast.LENGTH_LONG
            }
            return context.getString(R.string.share_notQueued) to Toast.LENGTH_LONG
        } finally {
            lease?.close(kept)
        }
        wake()
        return if (skipped > 0) context.copy(R.plurals.share_failureCount, skipped) to Toast.LENGTH_LONG else null
    }

    private suspend fun isImage(context: Context, uri: Uri, deadline: Long): Boolean {
        if (uri.scheme != ContentResolver.SCHEME_CONTENT || uri.authority?.startsWith(context.packageName) == true) return false
        val found = providers.run(deadline, uri.authority.orEmpty()) { context.contentResolver.getType(uri) }
        return found?.startsWith("image/") == true
    }

    private fun decodes(file: File): Boolean {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return false
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= DECODE_CHECK_PIXELS) sample *= 2
        val pixels = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return false
        pixels.recycle()
        return true
    }

    private suspend fun copyImage(context: Context, uri: Uri, file: File, lease: InboxBudget.Lease, deadline: Long): Long =
        providers.run(deadline, uri.authority.orEmpty()) { call ->
            if (!lease.hold()) throw IOException("share finished")
            try {
                val signal = CancellationSignal()
                call.onAbandon(Closeable { signal.cancel() })
                val descriptor = context.contentResolver.openAssetFileDescriptor(uri, "r", signal) ?: throw IOException("image unavailable")
                val input = try {
                    descriptor.createInputStream()
                } catch (error: IOException) {
                    descriptor.close()
                    throw error
                }
                call.onAbandon(input)
                input.use { source ->
                    file.outputStream().use { target ->
                        val buffer = ByteArray(64 * 1024)
                        var total = 0L
                        while (true) {
                            if (!call.active()) throw IOException("image read abandoned")
                            val read = source.read(buffer)
                            if (read < 0) break
                            if (!call.active()) throw IOException("image read abandoned")
                            if (total + read > MAX_PHOTO_INPUT_BYTES) throw IOException("image too large")
                            if (!lease.reserve(read.toLong())) throw IOException("share inbox full")
                            call.progressed()
                            target.write(buffer, 0, read)
                            total += read
                        }
                        total
                    }
                }
            } finally {
                lease.release()
            }
        }
}

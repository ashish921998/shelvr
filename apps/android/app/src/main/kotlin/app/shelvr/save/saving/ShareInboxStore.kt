package app.shelvr.save.saving

import android.content.Context
import app.shelvr.kit.saving.ShareInbox
import app.shelvr.save.BuildConfig
import java.io.File
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow

object ShareInboxStore {
    private const val DROP_NEXT_RESPONSE = "drop-next-save-response"
    private val wakes = MutableSharedFlow<Unit>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    val published: SharedFlow<Unit> = wakes

    fun inbox(context: Context): ShareInbox = ShareInbox(File(context.noBackupFilesDir, "share-inbox"))

    fun debugFault(context: Context): () -> Boolean = {
        BuildConfig.DEBUG && File(context.noBackupFilesDir, DROP_NEXT_RESPONSE).delete()
    }

    fun wake() {
        wakes.tryEmit(Unit)
    }
}

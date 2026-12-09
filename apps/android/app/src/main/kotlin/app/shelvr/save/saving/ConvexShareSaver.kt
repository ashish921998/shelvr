package app.shelvr.save.saving

import app.shelvr.kit.pro.PhotoSave
import app.shelvr.kit.pro.PhotoUploadFailure
import app.shelvr.kit.pro.SaveFailure
import app.shelvr.kit.saving.SaveRefused
import app.shelvr.kit.saving.SaveSource
import app.shelvr.kit.saving.ShareSaver
import app.shelvr.save.platform.Analytics
import dev.convex.android.ConvexClientWithAuth
import dev.convex.android.ConvexError
import app.shelvr.save.pro.ConvexPhotoSaveBackend
import app.shelvr.save.pro.MAX_PHOTO_INPUT_BYTES
import app.shelvr.save.pro.PhotoNormalizer
import java.io.File
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class ConvexShareSaver(
    private val client: ConvexClientWithAuth<String>,
    private val currentUser: () -> String?,
    private val dropResponse: () -> Boolean = { false },
) : ShareSaver {
    override val userId: String? get() = currentUser()

    override suspend fun saveLink(url: String, operationId: String, source: SaveSource, checkpoint: () -> Unit): String {
        checkpoint()
        val id = refusing { client.mutation<String>("items:createLinkItem", arguments("url" to url, operationId, source, Analytics.sessionId())) }
        if (dropResponse()) throw IOException("response dropped")
        return id
    }

    override suspend fun saveNote(text: String, operationId: String, source: SaveSource, checkpoint: () -> Unit) {
        checkpoint()
        refusing { client.mutation<String>("items:createNoteItem", arguments("text" to text, operationId, source, Analytics.sessionId())) }
    }

    override suspend fun saveImage(file: File, operationId: String, source: SaveSource, checkpoint: () -> Unit): String {
        checkpoint()
        if (file.length() > MAX_PHOTO_INPUT_BYTES) throw PhotoUploadFailure(SaveFailure.PHOTO_TOO_LARGE)
        val photo = withContext(Dispatchers.Default) { PhotoNormalizer.normalize(file.readBytes()) }
        return try {
            PhotoSave.save(photo, ConvexPhotoSaveBackend(client), operationId, saveSource = source.wire, analyticsSessionId = Analytics.sessionId(), checkpoint = checkpoint)
        } catch (error: ConvexError) {
            throw PhotoUploadFailure(SaveFailure.fromConvexErrorData(error.data))
        }
    }

    private suspend fun <T> refusing(call: suspend () -> T): T = try {
        call()
    } catch (error: ConvexError) {
        throw SaveRefused.fromConvexErrorData(error.data)
    }

    companion object {
        internal fun arguments(content: Pair<String, String>, operationId: String, source: SaveSource, sessionId: String?): Map<String, String> =
            mapOf(content, "operationId" to operationId, "saveSource" to source.wire) +
                listOfNotNull(sessionId?.let { "analyticsSessionId" to it })
    }
}

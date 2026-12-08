package app.shelvr.save.saving

import app.shelvr.kit.saving.SaveRefused
import app.shelvr.kit.saving.SaveSource
import app.shelvr.kit.saving.ShareSaver
import app.shelvr.save.platform.Analytics
import dev.convex.android.ConvexClientWithAuth
import dev.convex.android.ConvexError
import java.io.IOException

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

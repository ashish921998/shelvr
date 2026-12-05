package app.shelvr.kit.saving

import java.util.UUID

class PastedLink(val url: String, val operationId: String) {
    companion object {
        fun parse(input: String, retrying: PastedLink? = null): PastedLink? {
            val trimmed = input.trim()
            val url = if (trimmed.any { it.isWhitespace() }) {
                SharedWebLink.first(trimmed, requiringScheme = true) ?: return null
            } else {
                if (!trimmed.contains('.')) return null
                trimmed
            }
            val operationId = if (retrying?.url == url) retrying.operationId else "link:${UUID.randomUUID()}"
            return PastedLink(url, operationId)
        }
    }
}

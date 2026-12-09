package app.shelvr.kit.saving

import java.util.UUID
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class InboxPayload(
    val kind: Kind,
    val value: String,
    val operationId: String,
) {
    constructor(kind: Kind, value: String) : this(kind, value, "share:${UUID.randomUUID()}")

    @Serializable
    enum class Kind(val wire: String) {
        @SerialName("link") LINK("link"),
        @SerialName("note") NOTE("note"),
        @SerialName("image") IMAGE("image"),
    }
}

sealed interface ShareAttachment {
    data class Payload(val payload: InboxPayload) : ShareAttachment
    data class Caption(val text: String) : ShareAttachment

    companion object {
        fun explicitLinks(attachments: List<ShareAttachment>): List<String> =
            attachments.mapNotNull { (it as? Payload)?.payload?.takeIf { p -> p.kind == InboxPayload.Kind.LINK }?.value }

        fun webLink(text: String): ShareAttachment? =
            SharedWebLink.explicit(text)?.let { Payload(InboxPayload(InboxPayload.Kind.LINK, it)) }

        fun payloads(attachments: List<ShareAttachment>, sharedLinks: List<String> = emptyList()): List<InboxPayload> {
            val explicit = sharedLinks + explicitLinks(attachments)
            val resolved = attachments.mapNotNull { attachment ->
                when (attachment) {
                    is Payload -> attachment.payload
                    is Caption -> {
                        val text = attachment.text.trim()
                        when {
                            text.isEmpty() -> null
                            else -> SharedWebLink.first(text, explicitLinks = explicit)
                                ?.let { InboxPayload(InboxPayload.Kind.LINK, it) }
                                ?: InboxPayload(InboxPayload.Kind.NOTE, text)
                        }
                    }
                }
            }
            val containsLink = resolved.any { it.kind == InboxPayload.Kind.LINK }
            val links = mutableSetOf<String>()
            return resolved.filter {
                when (it.kind) {
                    InboxPayload.Kind.LINK -> links.add(it.value)
                    InboxPayload.Kind.NOTE -> !containsLink
                    InboxPayload.Kind.IMAGE -> true
                }
            }
        }
    }
}

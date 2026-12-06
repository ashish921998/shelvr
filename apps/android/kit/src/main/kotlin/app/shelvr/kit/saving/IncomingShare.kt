package app.shelvr.kit.saving

data class IncomingShare(
    val action: String?,
    val texts: List<CharSequence>,
    val streamCount: Int,
    val clipItemCount: Int,
) {
    val isShare: Boolean get() = action == SEND || action == SEND_MULTIPLE

    val withinBounds: Boolean
        get() = texts.size <= MAX_ITEMS && streamCount <= MAX_ITEMS && clipItemCount <= MAX_ITEMS &&
            texts.sumOf { it.length } <= MAX_TEXT && texts.sumOf { it.toString().toByteArray(Charsets.UTF_8).size } <= MAX_TEXT

    fun attachments(): List<ShareAttachment> = texts.map { text ->
        val trimmed = text.toString().trim()
        ShareAttachment.webLink(trimmed) ?: ShareAttachment.Caption(trimmed)
    }

    fun payloads(): List<InboxPayload> {
        if (!isShare || !withinBounds) return emptyList()
        val links = mutableSetOf<String>()
        val attachments = attachments()
        val shared = ShareAttachment.explicitLinks(attachments)
        return attachments
            .flatMap { ShareAttachment.payloads(listOf(it), shared) }
            .filter { it.kind != InboxPayload.Kind.LINK || links.add(it.value) }
    }

    companion object {
        const val SEND = "android.intent.action.SEND"
        const val SEND_MULTIPLE = "android.intent.action.SEND_MULTIPLE"
        const val MAX_ITEMS = 20
        const val MAX_TEXT = 262_144
    }
}

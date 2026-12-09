package app.shelvr.kit.library

import app.shelvr.kit.links.AppLink

object ReviewPrompt {
    const val READY_SAVES = 3
    const val SETTLE_MILLIS = 1_500L

    fun readyCount(saves: List<LibrarySave>): Int? {
        if (saves.any { it.isProcessing }) return null
        val ready = saves.count { it.status == "ready" && it.fixtureKey == null }
        return ready.takeIf { it >= READY_SAVES }
    }

    fun returnedFromSave(previous: List<AppLink>, next: List<AppLink>): Boolean =
        next.isEmpty() && previous.lastOrNull()?.path?.firstOrNull() == "item"
}

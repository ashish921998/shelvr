package app.shelvr.save.saving

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.core.content.IntentCompat
import app.shelvr.kit.saving.IncomingShare
import app.shelvr.save.MainActivity

class ShareActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return openApp()
        ShareInboxStore.receive(this, incomingShare(intent), streams(intent), intent.type) { if (!isDestroyed) openApp() }
    }

    private fun openApp() {
        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    private fun streams(intent: Intent): List<Uri> = if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
        IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
    } else {
        listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
    }

    private fun incomingShare(intent: Intent): IncomingShare {
        val texts = buildList {
            if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
                intent.getCharSequenceArrayListExtra(Intent.EXTRA_TEXT)?.let(::addAll)
            } else {
                intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.let(::add)
            }
            if (isEmpty()) {
                val clip = intent.clipData
                if (clip != null && clip.itemCount <= IncomingShare.MAX_ITEMS) {
                    for (index in 0 until clip.itemCount) clip.getItemAt(index).text?.let(::add)
                }
            }
        }
        return IncomingShare(intent.action, texts, streams(intent).size, intent.clipData?.itemCount ?: 0)
    }
}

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
        if (savedInstanceState == null) ShareInboxStore.receive(this, incomingShare(intent))
        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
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
        val streams = if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
            IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.size ?: 0
        } else {
            if (IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java) != null) 1 else 0
        }
        return IncomingShare(intent.action, texts, streams, intent.clipData?.itemCount ?: 0)
    }
}

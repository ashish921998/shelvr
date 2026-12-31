package h

import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.util.Log
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.widget.EditText
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.MutableStateFlow

private fun note(message: String) { Log.i("TYPING", message) }

private class Logged(target: InputConnection) : InputConnectionWrapper(target, true) {
    private fun around() = "'${getTextBeforeCursor(20, 0)}|${getTextAfterCursor(20, 0)}'"
    override fun commitText(text: CharSequence?, newCursorPosition: Int) = also { note("ime commitText '$text' at ${around()}") }.let { super.commitText(text, newCursorPosition) }
    override fun setComposingText(text: CharSequence?, newCursorPosition: Int) = also { note("ime setComposingText '$text' at ${around()}") }.let { super.setComposingText(text, newCursorPosition) }
    override fun setComposingRegion(start: Int, end: Int) = also { note("ime setComposingRegion $start-$end at ${around()}") }.let { super.setComposingRegion(start, end) }
    override fun setSelection(start: Int, end: Int) = also { note("ime setSelection $start-$end at ${around()}") }.let { super.setSelection(start, end) }
    override fun finishComposingText() = also { note("ime finishComposingText at ${around()}") }.let { super.finishComposingText() }
    override fun sendKeyEvent(event: KeyEvent) = also { note("ime sendKeyEvent ${event.keyCode} at ${around()}") }.let { super.sendKeyEvent(event) }
}

class TypingActivity : ComponentActivity() {
    private val flow = MutableStateFlow("")
    private var state by mutableStateOf("")

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN) note("key ${KeyEvent.keyCodeToString(event.keyCode)}")
        return super.dispatchKeyEvent(event)
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        note("touch ${event.actionMasked}")
        return super.dispatchTouchEvent(event)
    }

    override fun onCreate(saved: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(saved)
        val mode = intent.getStringExtra("mode") ?: "flow"
        note("start $mode")
        if (mode == "view") {
            val box = object : EditText(this) {
                override fun onCreateInputConnection(info: EditorInfo): InputConnection? = super.onCreateInputConnection(info)?.let {
                    note("connection created, selection ${info.initialSelStart}-${info.initialSelEnd}")
                    Logged(it)
                }
            }
            box.isSingleLine = true
            val root = FrameLayout(this)
            box.addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) = Unit
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) = Unit
                override fun afterTextChanged(s: Editable?) = note("text '$s'")
            })
            root.addView(box, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, 200).apply { topMargin = 520 })
            setContentView(root)
            return
        }
        setContent {
            if (mode == "flow") {
                val text by flow.collectAsStateWithLifecycle()
                Library(text) { note("text '$it'"); flow.value = it }
            } else {
                Library(state) { note("text '$it'"); state = it }
            }
        }
    }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun Library(query: String, onChange: (String) -> Unit) {
    val term = query.trim()
    val focus = LocalFocusManager.current
    InterceptPlatformTextInput({ request, next ->
        next.startInputMethod(PlatformTextInputMethodRequest { info ->
            request.createInputConnection(info).let {
                note("connection created, selection ${info.initialSelStart}-${info.initialSelEnd}")
                Logged(it)
            }
        })
    }) {
        LazyColumn(contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 200.dp)) {
            if (term.isEmpty()) item(key = "header") { Text("header") }
            item(key = "search") {
                TextField(
                    query,
                    onChange,
                    Modifier.fillMaxWidth(),
                    placeholder = { Text("Search") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
                )
            }
            if (term.isEmpty()) items(30) { Text("save $it") } else item(key = "none") { Text("No saves match $term") }
        }
    }
}

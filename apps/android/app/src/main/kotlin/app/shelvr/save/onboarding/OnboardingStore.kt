package app.shelvr.save.onboarding

import android.content.Context
import app.shelvr.kit.onboarding.OnboardingHandoff
import app.shelvr.kit.onboarding.OnboardingPreferences
import app.shelvr.kit.onboarding.SampleReel
import app.shelvr.kit.onboarding.WelcomeHandoff
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

class OnboardingStore(private val context: Context) : OnboardingPreferences {
    private val preferences by lazy { context.getSharedPreferences("onboarding", Context.MODE_PRIVATE) }
    private val lock = Mutex()
    private val _shellAccount = MutableStateFlow<String?>(null)
    @Volatile private var reels: List<SampleReel>? = null

    val shellAccount: StateFlow<String?> = _shellAccount.asStateFlow()

    override fun string(key: String): String? = preferences.getString(key, null)

    override fun flag(key: String): Boolean = preferences.getBoolean(key, false)

    override fun edit(changes: OnboardingPreferences.Editor.() -> Unit) {
        commit(changes)
    }

    fun commit(changes: OnboardingPreferences.Editor.() -> Unit): Boolean {
        val editor = preferences.edit()
        object : OnboardingPreferences.Editor {
            override fun putString(key: String, value: String) {
                editor.putString(key, value)
            }

            override fun putFlag(key: String, value: Boolean) {
                editor.putBoolean(key, value)
            }

            override fun remove(key: String) {
                editor.remove(key)
            }
        }.changes()
        return editor.commit()
    }

    suspend fun <T> io(block: OnboardingStore.() -> T): T = withContext(Dispatchers.IO) { lock.withLock { block() } }

    suspend fun reels(): List<SampleReel> = reels ?: withContext(Dispatchers.IO) {
        val text = runCatching { context.assets.open("onboarding/reels.json").bufferedReader().use { it.readText() } }.getOrDefault("[]")
        SampleReel.parse(text).also { reels = it }
    }

    fun readHandoff(account: String): OnboardingHandoff? = OnboardingHandoff.decode(string(WelcomeHandoff.handoffKey(account)))

    fun storeHandoff(account: String, handoff: OnboardingHandoff?) = edit {
        if (handoff == null) remove(WelcomeHandoff.handoffKey(account)) else putString(WelcomeHandoff.handoffKey(account), handoff.encode())
    }

    fun showingShell(account: String?) {
        _shellAccount.value = account
    }

    companion object {
        const val NOTIFICATIONS_DECIDED = "onboarding.notifications-decided"

        fun picture(name: String): String = "file:///android_asset/onboarding/$name"
    }
}

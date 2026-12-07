package app.shelvr.kit.onboarding

interface OnboardingPreferences {
    fun string(key: String): String?

    fun flag(key: String): Boolean

    fun edit(changes: Editor.() -> Unit)

    interface Editor {
        fun putString(key: String, value: String)

        fun putFlag(key: String, value: Boolean)

        fun remove(key: String)
    }
}

enum class WelcomePurpose { EXISTING, AFTER_QUESTIONS }

object WelcomeHandoff {
    const val FINISHED_KEY = "finishedWelcome"
    private const val PENDING_KEY = "welcome.signIn"

    fun progressKey(account: String?): String = account?.let { "onboarding.$it" } ?: "welcome.progress"

    fun completedKey(account: String): String = "onboarded.$account"

    fun handoffKey(account: String): String = "onboarding.pending.$account"

    fun stage(purpose: WelcomePurpose?, preferences: OnboardingPreferences) {
        preferences.edit { if (purpose == null) remove(PENDING_KEY) else putString(PENDING_KEY, purpose.name) }
    }

    fun consume(account: String, preferences: OnboardingPreferences) {
        val staged = preferences.string(PENDING_KEY) ?: return
        val purpose = WelcomePurpose.entries.firstOrNull { it.name == staged }
        if (purpose == null) preferences.edit { remove(PENDING_KEY) } else apply(purpose, account, preferences)
    }

    fun apply(purpose: WelcomePurpose, account: String, preferences: OnboardingPreferences) {
        val draft = preferences.string(progressKey(null))
        val completed = preferences.flag(completedKey(account))
        preferences.edit {
            when (purpose) {
                WelcomePurpose.EXISTING -> {
                    putFlag(completedKey(account), true)
                    putFlag(FINISHED_KEY, true)
                    remove(progressKey(account))
                }
                WelcomePurpose.AFTER_QUESTIONS -> if (!completed && draft != null) putString(progressKey(account), draft)
            }
            remove(progressKey(null))
            remove(PENDING_KEY)
        }
    }
}

package app.shelvr.kit.onboarding

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WelcomeHandoffTest {
    private class MemoryPreferences : OnboardingPreferences {
        val values = mutableMapOf<String, Any>()

        override fun string(key: String): String? = values[key] as? String

        override fun flag(key: String): Boolean = values[key] == true

        override fun edit(changes: OnboardingPreferences.Editor.() -> Unit) {
            object : OnboardingPreferences.Editor {
                override fun putString(key: String, value: String) {
                    values[key] = value
                }

                override fun putFlag(key: String, value: Boolean) {
                    values[key] = value
                }

                override fun remove(key: String) {
                    values.remove(key)
                }
            }.changes()
        }
    }

    private val draft = WelcomeHandoff.progressKey(null)

    @Test
    fun aWelcomeDraftFollowsOnlyTheNewAccountThatFinishedTheQuestions() {
        val preferences = MemoryPreferences()
        val progress = OnboardingProgress(city = "lisbon", step = OnboardingProgress.Step.NOTIFICATIONS, awaitingAccountAccess = true)
        preferences.values[draft] = progress.encode()
        WelcomeHandoff.apply(WelcomePurpose.AFTER_QUESTIONS, "chosen", preferences)
        val resumed = requireNotNull(OnboardingProgress.decode(preferences.string(WelcomeHandoff.progressKey("chosen"))))
        assertEquals("lisbon", resumed.city)
        assertEquals(true, resumed.awaitingAccountAccess)
        assertNull(preferences.string(draft))
        assertNull(preferences.string(WelcomeHandoff.progressKey("other")))
        assertFalse(preferences.flag(WelcomeHandoff.completedKey("chosen")))
    }

    @Test
    fun existingAccountSignInSkipsQuestionsWithoutClaimingAnotherAccountsDraft() {
        val preferences = MemoryPreferences()
        for (account in listOf(null, "chosen", "other")) preferences.values[WelcomeHandoff.progressKey(account)] = "1"
        WelcomeHandoff.apply(WelcomePurpose.EXISTING, "chosen", preferences)
        assertTrue(preferences.flag(WelcomeHandoff.completedKey("chosen")))
        assertTrue(preferences.flag(WelcomeHandoff.FINISHED_KEY))
        assertNull(preferences.string(WelcomeHandoff.progressKey("chosen")))
        assertNull(preferences.string(draft))
        assertEquals("1", preferences.string(WelcomeHandoff.progressKey("other")))
        preferences.values[draft] = "2"
        WelcomeHandoff.apply(WelcomePurpose.AFTER_QUESTIONS, "chosen", preferences)
        assertNull(preferences.string(WelcomeHandoff.progressKey("chosen")))
    }

    @Test
    fun aStagedChoiceIsConsumedOnceByTheAccountThatSignsIn() {
        val preferences = MemoryPreferences()
        preferences.values[draft] = "1"
        WelcomeHandoff.stage(WelcomePurpose.AFTER_QUESTIONS, preferences)
        WelcomeHandoff.consume("b", preferences)
        assertEquals("1", preferences.string(WelcomeHandoff.progressKey("b")))
        preferences.values[draft] = "2"
        WelcomeHandoff.consume("b", preferences)
        assertEquals("2", preferences.string(draft))
        WelcomeHandoff.stage(WelcomePurpose.EXISTING, preferences)
        WelcomeHandoff.consume("a", preferences)
        assertTrue(preferences.flag(WelcomeHandoff.completedKey("a")))
        WelcomeHandoff.stage(WelcomePurpose.EXISTING, preferences)
        WelcomeHandoff.stage(null, preferences)
        WelcomeHandoff.consume("c", preferences)
        assertFalse(preferences.flag(WelcomeHandoff.completedKey("c")))
    }

    @Test
    fun signingInFromACompletedInstallKeepsOnboardingScopedToTheAccount() {
        val preferences = MemoryPreferences()
        preferences.values[WelcomeHandoff.FINISHED_KEY] = true
        preferences.values[WelcomeHandoff.completedKey("returning")] = true
        preferences.values[WelcomeHandoff.progressKey("new")] = "1"
        for (account in listOf("returning", "new")) {
            WelcomeHandoff.stage(null, preferences)
            WelcomeHandoff.consume(account, preferences)
        }
        assertTrue(preferences.flag(WelcomeHandoff.completedKey("returning")))
        assertFalse(preferences.flag(WelcomeHandoff.completedKey("new")))
        assertEquals("1", preferences.string(WelcomeHandoff.progressKey("new")))
    }
}

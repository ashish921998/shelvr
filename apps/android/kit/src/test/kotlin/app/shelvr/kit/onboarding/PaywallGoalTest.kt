package app.shelvr.kit.onboarding

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PaywallGoalTest {
    private val copy = { key: String, city: String -> "$key|$city" }
    private val passport = { visited: Int -> "passport $visited" }

    @Test
    fun theFirstGoalInOrderNamesTheCopyAndTheCity() {
        val values = PaywallGoal.variables(OnboardingProgress(goals = setOf("food", "date"), city = "lisbon"), "Lisbon", copy, passport)
        assertEquals("date", values["goal"])
        assertEquals("lisbon", values["goal_city"])
        assertEquals("paywallGoal_dateHeadline|Lisbon", values["goal_headline"])
        assertEquals("paywallGoal_dateAnswerTwo|Lisbon", values["goal_answer_2"])
        assertEquals(11, values.size)
    }

    @Test
    fun withoutACityTravelAndFoodUseTheirNoCityCopyAndDropTheSecondAnswer() {
        val travel = PaywallGoal.variables(OnboardingProgress(goals = setOf("travel")), null, copy, passport)
        assertEquals("paywallGoal_travelHeadlineNoCity|", travel["goal_headline"])
        assertEquals("paywallGoal_travelTodayNoCity|", travel["goal_today"])
        assertEquals("paywallGoal_travelPlanTitleNoCity|", travel["goal_plan_title"])
        assertEquals("paywallGoal_travelSubline|", travel["goal_subline"])
        assertEquals("", travel["goal_answer_2"])
        assertEquals("", travel["goal_city"])
        val food = PaywallGoal.variables(OnboardingProgress(goals = setOf("food")), null, copy, passport)
        assertEquals("paywallGoal_foodHeadline|", food["goal_headline"])
        assertEquals("paywallGoal_foodTodayNoCity|", food["goal_today"])
    }

    @Test
    fun visitedCitiesReplaceTheHeadlineAndNoGoalSendsNothing() {
        val values = PaywallGoal.variables(OnboardingProgress(goals = setOf("date"), visitedCities = setOf("paris", "rome")), null, copy, passport)
        assertEquals("passport 2", values["goal_headline"])
        assertTrue(PaywallGoal.variables(OnboardingProgress(), "Lisbon", copy, passport).isEmpty())
    }
}

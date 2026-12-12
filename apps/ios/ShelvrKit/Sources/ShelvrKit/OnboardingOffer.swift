import ShelvrInbox

extension OnboardingProgress {
  public func paywallVariables(cityName: String?, copy: Copy) -> [String: String] {
    guard let goal = ["date", "travel", "food"].first(where: goals.contains) else { return [:] }
    var values = ["goal": goal, "goal_city": city ?? ""]
    for (key, suffix) in [
      ("goal_headline", "Headline"), ("goal_subline", "Subline"), ("goal_photo_tag", "PhotoTag"),
      ("goal_answer_1", "AnswerOne"), ("goal_answer_2", "AnswerTwo"), ("goal_today", "Today"),
      ("goal_plan_title", "PlanTitle"), ("goal_benefit_title", "BenefitTitle"), ("goal_benefit_body", "BenefitBody")
    ] {
      let noCity = cityName == nil && ((goal == "travel" && ["Headline", "Today", "PlanTitle"].contains(suffix))
        || (goal == "food" && suffix == "Today"))
      let label = "paywallGoal." + goal + suffix + (noCity ? "NoCity" : "")
      values[key] = cityName == nil && suffix == "AnswerTwo" ? "" : copy(label, ["city": cityName ?? ""])
    }
    if goal == "date" || goal == "travel" {
      let prefix = "firstOffer." + goal
      let cityValues = ["city": cityName ?? ""]
      for (key, suffix) in [("goal_headline", "Title"), ("goal_plan_title", "Plans")] {
        values[key] = copy(prefix + suffix + (cityName == nil ? "NoCity" : ""), cityValues)
      }
      values["goal_subline"] = copy(prefix + "Body")
      values["goal_benefit_title"] = copy(prefix + "Benefit")
      values["goal_benefit_body"] = copy(prefix + "Body")
      values["goal_activity"] = goal == "date" ? (style ?? .coffee).rawValue : (focus ?? .sights).rawValue
    }
    if !visitedCities.isEmpty {
      values["goal_headline"] = copy("passport.paywallHeadline", count: visitedCities.count)
    }
    return values
  }
}

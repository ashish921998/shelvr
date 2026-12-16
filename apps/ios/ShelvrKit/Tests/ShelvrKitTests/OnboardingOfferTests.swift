import Foundation
import Testing
import ShelvrInbox
@testable import ShelvrKit

@Test func paywallUsesTheSelectedDestinationAndActivityInEveryLocale() throws {
  let bundle = try #require(Bundle(url: CopyTests.locales))
  for locale in Copy.supportedLocales {
    let copy = Copy(bundle: bundle, preferredLanguages: [locale])
    var plan = OnboardingProgress()
    #expect(plan.paywallVariables(cityName: nil, copy: copy).isEmpty)
    for (goal, city, activity) in [("date", "miami", "drinks"), ("travel", "bali", "outdoors")] {
      plan.choose(goal: goal)
      plan.city = city
      if goal == "date" { plan.style = .drinks } else { plan.focus = .outdoors }
      let name = copy("tripTeaser.city" + city.capitalized)
      let vars = plan.paywallVariables(cityName: name, copy: copy)
      #expect(vars["goal"] == goal && vars["goal_city"] == city)
      #expect(vars["goal_activity"] == activity)
      #expect(vars["goal_answer_2"] == name)
      #expect(vars["goal_headline"]?.contains(name) == true)
      #expect(vars["goal_plan_title"]?.contains(name) == true)
      #expect(!vars.values.contains { $0.isEmpty || $0.hasPrefix("firstOffer.") || $0.contains("%{") })
      plan.city = nil
      let skipped = plan.paywallVariables(cityName: nil, copy: copy)
      #expect(skipped["goal_city"] == "" && skipped["goal_answer_2"] == "")
      #expect(!skipped.values.contains { $0.contains(name) || $0.hasPrefix("firstOffer.") || $0.contains("%{") })
    }
  }
}

@Test func offerArtworkTracksThePlanAcrossBothPathsAndSkips() throws {
  let copy = Copy(bundle: try #require(Bundle(url: CopyTests.locales)), preferredLanguages: ["en"])
  var progress = OnboardingProgress()
  for goal in ["travel", "date"] {
    progress.choose(goal: goal)
    for city in ["bali", "miami", nil] {
      progress.city = city
      func check() throws {
        let values = progress.paywallVariables(cityName: city, copy: copy)
        let activity = try #require(values["goal_activity"])
        let destination = try #require(values["goal_city"])
        let pictures = FirstPlan(progress).coverImages
        #expect(pictures.contains("plan-" + activity))
        if city != nil {
          #expect(pictures.contains("library-city-" + destination))
        } else {
          #expect(destination.isEmpty)
        }
      }
      if progress.plansTrip {
        for focus in FirstPlan.Focus.allCases + [nil] {
          progress.focus = focus
          try check()
        }
      } else {
        for style in FirstPlan.Style.allCases + [nil] {
          progress.style = style
          try check()
        }
      }
    }
  }
}

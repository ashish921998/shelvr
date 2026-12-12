import Foundation
import Testing
@testable import ShelvrKit

@Test func everyReelCityHasDistinctDateAndTripSuggestions() throws {
  let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    .appendingPathComponent("../../../Shelvr")
  struct Reel: Decodable { let id: String }
  let reels = try JSONDecoder().decode([Reel].self, from: Data(contentsOf: folder.appendingPathComponent("OnboardingReels.json")))
  let cities = try JSONDecoder().decode([String: FirstPlan.City].self, from: Data(contentsOf: folder.appendingPathComponent("FirstPlans.json")))
  #expect(Set(reels.map(\.id)) == Set(cities.keys))
  for (id, places) in cities {
    var progress = OnboardingProgress()
    progress.choose(goal: "date")
    progress.city = id
    for style in FirstPlan.Style.allCases {
      progress.style = style
      for spend in FirstPlan.Spend.allCases {
        progress.spend = spend
        let names = FirstPlan(progress).days(in: places).flatMap { $0.map(\.name) }
        #expect(Set(names).count == (spend == .simple ? 2 : 3), "\(id) \(style)")
      }
    }
    progress.choose(goal: "travel")
    progress.city = id
    for party in FirstPlan.Party.allCases {
      progress.party = party
      for focus in FirstPlan.Focus.allCases {
        progress.focus = focus
        for duration in 1...3 {
          progress.duration = duration
          let days = FirstPlan(progress).days(in: places)
          #expect(days.count == duration && days.allSatisfy { $0.count >= 2 }, "\(id) \(party) \(focus)")
          let names = days.flatMap { $0.map(\.name) }
          #expect(names.count == Set(names).count)
        }
      }
    }
  }
}

@Test func aSkippedCityIsLabeledAsAnExample() {
  var progress = OnboardingProgress()
  progress.choose(goal: "date")
  #expect(FirstPlan(progress).example)
  progress.city = "austin"
  #expect(!FirstPlan(progress).example)
}

@Test func returningUserCanKeepThePlanWithoutRepeatingOnboarding() throws {
  let suite = UUID().uuidString
  let defaults = try #require(UserDefaults(suiteName: suite))
  defer { defaults.removePersistentDomain(forName: suite) }
  defaults.set(true, forKey: "swift.onboarded.alice")
  var progress = OnboardingProgress()
  progress.choose(goal: "date")
  progress.city = "austin"
  progress.style = .dinner
  progress.step = .summary
  progress.awaitingAccountAccess = true
  defaults.set(try JSONEncoder().encode(progress), forKey: WelcomeHandoff.progressKey(nil))
  WelcomeHandoff.apply(.afterQuestions, to: "alice", defaults: defaults)
  #expect(FirstPlan.kept(for: "alice", defaults: defaults) == FirstPlan(progress))
  #expect(defaults.data(forKey: WelcomeHandoff.progressKey("alice")) == nil)
  progress.back()
  #expect(progress.awaitingAccountAccess == nil)
}

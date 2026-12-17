import Foundation
import Testing
import ShelvrInbox
@testable import ShelvrKit

@Test func everyReelCityHasDistinctDateAndTripSuggestions() throws {
  let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    .appendingPathComponent("../../../Shelvr")
  struct Reel: Decodable {
    struct Place: Decodable {
      let name: String
      let lat, lng: Double
    }
    let id, creator: String
    let url: URL
    let places: [Place]
  }
  let reels = try JSONDecoder().decode([Reel].self, from: Data(contentsOf: folder.appendingPathComponent("OnboardingReels.json")))
  let cities = try JSONDecoder().decode([String: FirstPlan.City].self, from: Data(contentsOf: folder.appendingPathComponent("FirstPlans.json")))
  #expect(reels.count == 50)
  #expect(Set(reels.map(\.url)).count == reels.count)
  #expect(Set(reels.map(\.id)).count == reels.count)
  #expect(Set(reels.map(\.id)) == Set(cities.keys))
  for reel in reels {
    #expect(reel.url.host == "www.instagram.com" && reel.url.path.hasPrefix("/reel/"))
    #expect(reel.creator.hasPrefix("@") && reel.creator.count > 1)
    #expect(reel.places.count == 3 && Set(reel.places.map(\.name)).count == 3)
    for place in reel.places {
      #expect(!place.name.isEmpty && abs(place.lat) <= 90 && abs(place.lng) <= 180)
    }
    let image = try Data(contentsOf: folder.appendingPathComponent("CityPictures/library-city-\(reel.id).jpg"))
    #expect(image.starts(with: [0xff, 0xd8, 0xff]), "\(reel.id)")
  }
  for locale in Copy.supportedLocales {
    let data = try Data(contentsOf: CopyTests.locales.appending(path: "\(locale).json"))
    let catalog = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    for reel in reels {
      let key = "tripTeaser.city" + reel.id.split(separator: "-").map { $0.capitalized }.joined()
      #expect((catalog[key] as? String)?.isEmpty == false, "\(locale) \(key)")
    }
  }
  for (id, places) in cities {
    var progress = OnboardingProgress()
    progress.choose(goal: "date")
    progress.city = id
    for style in FirstPlan.Style.allCases {
      progress.style = style
      for spend in FirstPlan.Spend.allCases {
        progress.spend = spend
        let names = FirstPlan(progress).days(in: places).flatMap { $0.map(\.name) }
        #expect(Set(names.map { $0.lowercased() }).count == (spend == .simple ? 2 : 3), "\(id) \(style)")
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
          if party == .couple && focus != .food {
            #expect(days.first?.last?.label == "datePlan.slotDinner", "\(id) \(focus)")
          }
          #expect(days.count == duration && days.allSatisfy { $0.count >= 2 }, "\(id) \(party) \(focus)")
          let names = days.flatMap { $0.map(\.name) }
          #expect(names.count == Set(names.map { $0.lowercased() }).count)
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

@Test func threeDayPlansDoNotRepeatAStopWithDifferentCapitalization() {
  let places = FirstPlan.City(dinner: "Dinner", drinks: "Drinks", dessert: "Dessert", walk: "Park",
    lunch: "Cafe", supper: "Nima Sushi", brunch: "Brunch", coffee: "Coffee",
    days: [["Museum", "Lunch", "Gallery", "Bistro"], ["Square", "NIMA Sushi", "Bridge", "Market"]])
  var progress = OnboardingProgress()
  progress.choose(goal: "travel")
  progress.duration = 3
  let days = FirstPlan(progress).days(in: places)
  #expect(days.flatMap { $0 }.filter { $0.name.lowercased() == "nima sushi" }.map(\.name) == ["NIMA Sushi"])
}

@Test func onlyWholeReelPlaceNamesAreAttributedToTheReel() {
  let names = ["Mission San Jose", "Union Station", "Al Seef", "Jo’s Coffee"]
  #expect(FirstPlan.Stop("morning", "Mission San José").isFromReel(names))
  #expect(FirstPlan.Stop("morning", "JO'S COFFEE").isFromReel(names))
  #expect(!FirstPlan.Stop("lunch", "Snooze Union Station").isFromReel(names))
  #expect(!FirstPlan.Stop("lunch", "Al Fanar Restaurant Al Seef").isFromReel(names))
  #expect(!FirstPlan.Stop("lunch", "Jo’s Coffee").isFromReel([]))
}

@Test func miamiReelSourcesSurviveReopeningAndTorontoDoesNotRepeatPai() throws {
  let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../Shelvr")
  struct Reel: Decodable {
    struct Place: Decodable { let name: String }
    let id: String
    let places: [Place]
  }
  let reels = try JSONDecoder().decode([Reel].self, from: Data(contentsOf: folder.appendingPathComponent("OnboardingReels.json")))
  let cities = try JSONDecoder().decode([String: FirstPlan.City].self, from: Data(contentsOf: folder.appendingPathComponent("FirstPlans.json")))
  var progress = OnboardingProgress()
  progress.choose(goal: "travel")
  progress.party = .solo
  progress.focus = .sights
  progress.duration = 3
  progress.city = "miami"
  let reopened = try JSONDecoder().decode(FirstPlan.self, from: JSONEncoder().encode(FirstPlan(progress)))
  let reel = try #require(reels.first { $0.id == reopened.city })
  let miami = try #require(cities[reopened.city])
  let first = try #require(reopened.days(in: miami).first)
  #expect(first.filter { $0.isFromReel(reel.places.map(\.name)) }.map(\.name) == ["Vizcaya Museum & Gardens"])
  #expect(first.contains { !$0.isFromReel(reel.places.map(\.name)) })
  progress.city = "toronto"
  let toronto = try #require(cities["toronto"])
  let days = FirstPlan(progress).days(in: toronto)
  #expect(days.count == 3)
  #expect(days.flatMap { $0 }.filter { $0.name.lowercased().hasPrefix("pai") }.count == 1)
}

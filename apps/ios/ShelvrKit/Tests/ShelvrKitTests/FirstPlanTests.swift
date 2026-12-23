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
    let reel = try #require(reels.first { $0.id == id }).places.map(\.name)
    var progress = OnboardingProgress()
    progress.choose(goal: "date")
    progress.city = id
    for style in FirstPlan.Style.allCases {
      progress.style = style
      for spend in FirstPlan.Spend.allCases {
        progress.spend = spend
        let plan = FirstPlan(progress)
        let stops = plan.days(in: places, reel: reel).flatMap { $0 }
        #expect(stops.contains { $0.isFromReel(reel) })
        if style == .walk { #expect(stops.contains { $0.name == places.walk }) }
        #expect(stops.count == (spend == .simple ? 2 : 3))
        #expect(Set(stops.map(\.name)).count == stops.count)
        let names = plan.days(in: places).flatMap { $0.map(\.name) }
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
          let days = FirstPlan(progress).days(in: places, reel: reel)
          #expect(days.contains { day in day.contains { $0.isFromReel(reel) } })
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

@Test func combinedChoicesSurviveReopeningAndRespectStopLimits() throws {
  let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../Shelvr")
  let cities = try JSONDecoder().decode([String: FirstPlan.City].self, from: Data(contentsOf: folder.appendingPathComponent("FirstPlans.json")))
  let places = try #require(cities["barcelona"])
  let reel = ["Reel A", "Reel B", "Reel C"]
  var draft = OnboardingProgress()
  draft.choose(goal: "date")
  draft.city = "barcelona"
  draft.activities = [.dinner, .dessert, .walk, .coffee]
  draft.spend = .simple
  let date = try JSONDecoder().decode(FirstPlan.self, from: JSONEncoder().encode(FirstPlan(draft)))
  let stops = try #require(date.days(in: places, reel: reel).first)
  #expect(stops.map(\.name) == [places.dinner, places.dessert])
  #expect(date.moreIdeas(in: places, reel: reel).map(\.name) == [places.walk, places.coffee, "Reel C"])
  draft.activities = [.coffee, .walk]
  draft.spend = .extra
  let longer = FirstPlan(draft)
  #expect(longer.days(in: places, reel: reel).first?.map(\.name) == [places.coffee, places.walk, "Reel C"])
  #expect(longer.moreIdeas(in: places, reel: reel).isEmpty)
  draft.activities = [.coffee, .dessert]
  draft.spend = .simple
  draft.city = "las-vegas"
  let vegas = try #require(cities["las-vegas"])
  let shared = try #require(FirstPlan(draft).days(in: vegas, reel: reel).first)
  #expect(shared.map(\.name) == [vegas.coffee, "Reel C"])
  #expect(shared.first?.otherLabels == ["trip.slotDessert"])
  draft.choose(goal: "travel")
  draft.interests = [.food, .sights, .outdoors]
  draft.duration = 1
  for (id, city) in cities {
    draft.city = id
    let trip = try JSONDecoder().decode(FirstPlan.self, from: JSONEncoder().encode(FirstPlan(draft)))
    let day = try #require(trip.days(in: city, reel: reel).first)
    let names = Set(day.map(\.name))
    #expect(names.isSuperset(of: [city.brunch, city.days[0][0], city.walk, "Reel A"]), "\(id)")
    #expect(names.count == day.count)
  }
}

@Test func onboardingCoversEveryTripLengthWithoutDuplicateStops() throws {
  struct Reel: Decodable {
    struct Place: Decodable { let name: String }
    let id: String
    let places: [Place]
  }
  let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../Shelvr")
  let cities = try JSONDecoder().decode([String: FirstPlan.City].self, from: Data(contentsOf: folder.appendingPathComponent("FirstPlans.json")))
  let reels = try JSONDecoder().decode([Reel].self, from: Data(contentsOf: folder.appendingPathComponent("OnboardingReels.json")))
  for reel in reels {
    let city = try #require(cities[reel.id])
    let names = reel.places.map(\.name)
    var draft = OnboardingProgress()
    draft.choose(goal: "travel")
    draft.city = reel.id
    draft.interests = [.food, .sights, .outdoors]
    draft.duration = 15
    for party in FirstPlan.Party.allCases {
      draft.party = party
      for interests: [FirstPlan.Focus] in [[.sights, .outdoors], [.sights, .food], [.outdoors, .food], FirstPlan.Focus.allCases] {
        draft.interests = interests
        let trip = FirstPlan(draft).days(in: city)
        #expect(trip.allSatisfy { $0.count >= 2 }, "\(reel.id), \(party), \(interests)")
      }
    }
    draft.party = nil
    for skipped in [false, true] {
      draft.skippedShare = skipped
      for length in 1...TripSetup.maxDays {
        draft.duration = length
        let plan = try JSONDecoder().decode(FirstPlan.self, from: JSONEncoder().encode(FirstPlan(draft)))
        let days = plan.days(in: city, reel: names)
        #expect(days.count == length, "\(reel.id), \(length)")
        #expect(days.allSatisfy { $0.count >= 2 }, "\(reel.id), \(length)")
        let stops = days.flatMap { $0 }.map { $0.name.lowercased() }
        #expect(Set(stops).count == stops.count, "\(reel.id), \(length)")
        if !skipped {
          #expect(days.joined().contains { $0.isFromReel(names) }, "\(reel.id), \(length)")
        }
      }
    }
  }
}

import Foundation

public struct FirstPlan: Codable, Equatable, Sendable {
  public enum Style: String, CaseIterable, Codable, Sendable {
    case coffee, dinner, drinks, walk, dessert
  }
  public enum Spend: String, CaseIterable, Codable, Sendable {
    case simple, extra
  }
  public enum Party: String, CaseIterable, Codable, Sendable {
    case solo, couple, friends, family
  }
  public enum Focus: String, CaseIterable, Codable, Sendable {
    case sights, food, outdoors
  }
  public struct City: Decodable, Sendable {
    let dinner, drinks, dessert, walk, lunch, supper, brunch, coffee: String
    let days: [[String]]
    private(set) var additionalDays: [[String]]?
    public private(set) var photos: [String: String]?
    public private(set) var icons: [String: String]?
  }

  public struct Stop: Equatable, Sendable {
    public let label: String
    public fileprivate(set) var otherLabels: [String] = []
    public let name: String

    public func isFromReel(_ places: [String]) -> Bool {
      func key(_ value: String) -> String {
        value.folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: Locale(identifier: "en_US_POSIX"))
          .filter { $0.isLetter || $0.isNumber }
      }
      let expected = key(name)
      return !expected.isEmpty && places.contains { key($0) == expected }
    }

    init(_ label: String, _ name: String) {
      self.label = label
      self.name = name
    }
  }

  public let includeReel: Bool?
  public let style: Style?
  private let dateChoices: [Style]?
  private let tripChoices: [Focus]?
  public let spend: Spend?
  public let party: Party?
  public let focus: Focus?
  public let duration: Int?
  public let city: String
  public let trip: Bool
  public let example: Bool

  public init(_ progress: OnboardingProgress) {
    includeReel = !progress.skippedShare && progress.city != nil
    city = StarterCity.previewed(progress.city)
    trip = progress.plansTrip
    example = progress.city == nil
    dateChoices = progress.activities.count > 1 ? progress.activities : nil
    tripChoices = progress.interests.count > 1 ? progress.interests : nil
    style = progress.style
    spend = progress.spend
    party = progress.party
    focus = progress.focus
    duration = progress.duration
  }

  public static func key(_ account: String) -> String { "swift.firstPlan." + account }

  public func days(in places: City) -> [[Stop]] {
    if !trip { return [date(in: places)] }
    guard places.days.count == 2, places.days.allSatisfy({ $0.count == 4 }) else { return [] }
    let walk = Stop("trip.slotWalk", places.walk)
    let coffee = Stop("trip.slotCoffee", places.coffee)
    let dessert = Stop("trip.slotDessert", places.dessert)
    let brunch = Stop("trip.slotBrunch", places.brunch)
    let day = places.days[0]
    let next = places.days[1]
    let start = switch focus ?? .sights {
    case .food: brunch
    case .outdoors: walk
    case .sights: Stop("onboarding.sceneMorning", day[0])
    }
    let dinnerTaken = [start.name, day[1], day[2]].contains { $0.lowercased() == places.dinner.lowercased() }
    let dinner = Stop("datePlan.slotDinner", dinnerTaken ? day[3] : places.dinner)
    let end = switch party ?? .solo {
    case .solo: coffee
    case .couple: focus == .food ? Stop("trip.slotDrinks", places.drinks) : dinner
    case .friends: focus == .food ? walk : Stop("datePlan.slotDinner", day[3])
    case .family: dessert
    }
    let lunch = Stop("onboarding.sceneLunch", day[1])
    let afternoon = Stop("onboarding.sceneAfternoon", day[2])
    let second = [Stop("onboarding.sceneMorning", next[0]), Stop("onboarding.sceneLunch", next[1]),
      Stop("onboarding.sceneAfternoon", next[2]), Stop("datePlan.slotDinner", next[3])]
    let third = [coffee, Stop("onboarding.sceneMorning", day[0]), Stop("onboarding.sceneLunch", places.lunch),
      walk, dessert, Stop("datePlan.slotDinner", places.supper)]
    var seen = Set<String>()
    var first = focus == .food
      ? [start, afternoon, Stop("datePlan.slotDinner", day[3]), end]
      : [start, lunch, afternoon, end]
    if let tripChoices {
      first = []
      if tripChoices.contains(.food) { first.append(brunch) }
      if tripChoices.contains(.sights) { first.append(Stop("onboarding.sceneMorning", day[0])) }
      if tripChoices.contains(.outdoors) { first.append(walk) }
      first.append(afternoon)
      first.append(end)
    }
    let length = min(TripSetup.maxDays, max(1, duration ?? 1))
    var itinerary = [first, second, third]
    if length > itinerary.count {
      for pair in (places.additionalDays ?? []).prefix(length - itinerary.count) where pair.count == 2 {
        itinerary.append([Stop("onboarding.sceneMorning", pair[0]), Stop("onboarding.sceneAfternoon", pair[1])])
      }
    }
    var route = itinerary.prefix(length).map { stops in
      stops.filter { seen.insert($0.name.lowercased()).inserted }
    }
    if route.count >= 3 {
      for fallback in [lunch, brunch, dinner, Stop("trip.slotDrinks", places.drinks)] where route[2].count < 2 {
        if seen.insert(fallback.name.lowercased()).inserted { route[2].insert(fallback, at: 0) }
      }
    }
    return route
  }

  public func days(in places: City, reel: [String]) -> [[Stop]] {
    var route = days(in: places)
    guard includeReel == true, !reel.isEmpty else { return route }
    let original = route.flatMap { $0 }
    var available = reel.filter { name in !original.contains { $0.isFromReel([name]) } }
    for index in route.indices where !available.isEmpty {
      guard !route[index].contains(where: { $0.isFromReel(reel) }) else { continue }
      if trip {
        let stop = Stop("hybrid.stop", available.removeFirst())
        if let slot = route[index].firstIndex(where: { $0.label == "onboarding.sceneAfternoon" }) {
          route[index][slot] = stop
        } else {
          route[index].insert(stop, at: max(0, route[index].count - 1))
        }
      } else if let dateChoices {
        if dateOptions(dateChoices, in: places).count < stopLimit, let last = route[index].indices.last {
          route[index][last] = Stop("hybrid.stop", available.removeLast())
        }
      } else if let slot = route[index].firstIndex(where: { stop in
        style == .walk ? stop.label != "trip.slotWalk" : stop.label == "trip.slotWalk"
      }) {
        route[index][slot] = Stop("hybrid.stop", available.removeLast())
      }
    }
    return route
  }

  private var stopLimit: Int { spend == .extra ? 3 : 2 }

  private func activity(_ choice: Style, in places: City) -> Stop {
    switch choice {
    case .coffee: Stop("trip.slotCoffee", places.coffee)
    case .dinner: Stop("datePlan.slotDinner", places.dinner)
    case .drinks: Stop("trip.slotDrinks", places.drinks)
    case .walk: Stop("trip.slotWalk", places.walk)
    case .dessert: Stop("trip.slotDessert", places.dessert)
    }
  }

  private func dateOptions(_ choices: [Style], in places: City) -> [Stop] {
    var options: [Stop] = []
    for choice in choices {
      let stop = activity(choice, in: places)
      if let index = options.firstIndex(where: { $0.name == stop.name }) {
        options[index].otherLabels.append(stop.label)
      } else {
        options.append(stop)
      }
    }
    return options
  }

  public func moreIdeas(in places: City, reel: [String]) -> [Stop] {
    guard !trip, let dateChoices else { return [] }
    let route = days(in: places, reel: reel).flatMap { $0 }
    var ideas = dateOptions(dateChoices, in: places).filter { !route.contains($0) }
    if includeReel == true, let name = reel.last, !(route + ideas).contains(where: { $0.isFromReel(reel) }) {
      ideas.append(Stop("hybrid.stop", name))
    }
    return ideas
  }

  private func date(in places: City) -> [Stop] {
    if let dateChoices {
      var options = dateOptions(dateChoices, in: places)
      for fallback in [Style.walk, .coffee, .dinner] where options.count < stopLimit {
        let stop = activity(fallback, in: places)
        if !options.contains(where: { $0.name == stop.name }) { options.append(stop) }
      }
      return Array(options.prefix(stopLimit))
    }
    let walk = Stop("trip.slotWalk", places.walk)
    let coffee = Stop("trip.slotCoffee", places.coffee)
    let dinner = Stop("datePlan.slotDinner", places.dinner)
    let drinks = Stop("trip.slotDrinks", places.drinks)
    let dessert = Stop("trip.slotDessert", places.dessert)
    let extra = spend == .extra
    switch style ?? .coffee {
    case .coffee: return extra ? [coffee, walk, Stop("onboarding.sceneLunch", places.lunch)] : [coffee, walk]
    case .dinner: return extra ? [dinner, dessert, walk] : [dinner, walk]
    case .drinks: return extra ? [dinner, drinks, walk] : [walk, drinks]
    case .walk: return extra ? [walk, Stop("trip.slotBrunch", places.brunch), dinner] : [walk, coffee]
    case .dessert: return extra ? [dinner, walk, dessert] : [walk, dessert]
    }
  }
}

extension FirstPlan {
  public func keep(for account: String, defaults: UserDefaults = .standard) throws {
    defaults.set(try JSONEncoder().encode(self), forKey: Self.key(account))
  }

  public static func kept(for account: String, defaults: UserDefaults = .standard) -> Self? {
    defaults.data(forKey: key(account)).flatMap { try? JSONDecoder().decode(Self.self, from: $0) }
  }
}

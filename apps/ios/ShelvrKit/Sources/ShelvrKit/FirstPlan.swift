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
    public private(set) var photos: [String: String]?
    public private(set) var icons: [String: String]?
  }

  public struct Stop: Equatable, Sendable {
    public let label: String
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

  public let style: Style?
  public let spend: Spend?
  public let party: Party?
  public let focus: Focus?
  public let duration: Int?
  public let city: String
  public let trip: Bool
  public let example: Bool

  public init(_ progress: OnboardingProgress) {
    city = StarterCity.previewed(progress.city)
    trip = progress.plansTrip
    example = progress.city == nil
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
    let first = focus == .food
      ? [start, afternoon, Stop("datePlan.slotDinner", day[3]), end]
      : [start, lunch, afternoon, end]
    return [first, second, third].prefix(min(3, max(1, duration ?? 1))).map { stops in
      stops.filter { seen.insert($0.name.lowercased()).inserted }
    }
  }

  private func date(in places: City) -> [Stop] {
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

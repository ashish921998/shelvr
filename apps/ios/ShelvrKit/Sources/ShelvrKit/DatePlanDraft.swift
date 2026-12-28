import ConvexMobile
import Foundation

public enum DateAsk: String, CaseIterable, Sendable {
  case classic, lowkey, surprise

  public var titleKey: String {
    switch self {
    case .classic: "datePlan.slotDinner"
    case .lowkey: "datePlan.slotCoffee"
    case .surprise: "datePlan.surprise"
    }
  }

  public static func suggested(by kinds: DateKinds, day: PlanDay, now: Date, timeZone: TimeZone = .current) -> DateAsk? {
    let evening = day != PlanDay.today(timeZone: timeZone, now: now) || DateClock.minutes(of: now, in: timeZone) >= 15 * 60
    return (evening ? [.classic, .lowkey] : [.lowkey, .classic]).first { kinds.offers($0.rawValue) }
  }
}

public enum DateClock {
  static let latestStart = 23 * 60

  static func minutes(of date: Date, in timeZone: TimeZone) -> Int {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    let parts = calendar.dateComponents([.hour, .minute], from: date)
    return (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
  }

  public static func defaultDay(now: Date, timeZone: TimeZone = .current) -> PlanDay {
    let today = PlanDay.today(timeZone: timeZone, now: now)
    return minutes(of: now, in: timeZone) >= 22 * 60 ? today.adding(1) : today
  }

  public static func suggestedStart(kind: String, on day: PlanDay, now: Date, timeZone: TimeZone = .current) -> Int {
    let usual = kind == "lowkey" ? 10 * 60 : 19 * 60
    guard day == PlanDay.today(timeZone: timeZone, now: now) else { return usual }
    let soonest = (minutes(of: now, in: timeZone) + 59) / 30 * 30
    return min(max(usual, soonest), latestStart)
  }
}

public struct DateWhen: Equatable, Sendable {
  public let date: String
  public let classic: Int
  public let lowkey: Int

  public init?(day: PlanDay, chosen: Int?, timeEdited: Bool, now: Date, timeZone: TimeZone = .current) {
    if timeEdited, chosen == nil { return nil }
    func start(_ kind: String) -> Int {
      (timeEdited ? chosen : nil) ?? DateClock.suggestedStart(kind: kind, on: day, now: now, timeZone: timeZone)
    }
    date = day.key
    classic = start("classic")
    lowkey = start("lowkey")
  }

  var arguments: [String: ConvexEncodable?] {
    ["date": date, "classic": Double(classic), "lowkey": Double(lowkey)]
  }
}

public struct DateLook: Equatable, Sendable {
  public let titleKey: String
  public let cover: String

  public init(titleKey: String, cover: String) {
    self.titleKey = titleKey
    self.cover = cover
  }
}

extension EveningStop {
  private static let drinks: Set<String> = ["Nightlife", "Brewery", "Winery", "Distillery", "🍸", "🍷", "🍺", "🥃"]
  private static let sweets: Set<String> = ["🍨", "🍰", "🍩", "🥐"]
  private static let kinds: [String: PlaceKind] = ["Restaurant": .food, "FoodMarket": .food, "Cafe": .coffee, "Bakery": .dessert,
    "Nightlife": .drinks, "Brewery": .drinks, "Winery": .drinks, "Distillery": .drinks]

  public var emoji: String? {
    category.flatMap { MapPlace.categories[$0] } ?? MapPlace.cuisineIcon(named: name)
  }

  public func placeKind(dateKind: String?) -> PlaceKind {
    if let category, let kind = Self.kinds[category] { return kind }
    if let category, MapPlace.categories[category] != nil { return .activities }
    guard let dateKind else { return .activities }
    switch (dateKind, slot) {
    case ("lowkey", "first"): return .coffee
    case ("lowkey", _): return .activities
    case (_, "first"): return .food
    default: return .dateNight
    }
  }

  public func artwork(dateKind: String?) -> String {
    if let emoji { return emoji }
    guard let dateKind else { return "📍" }
    return MapPlace.kindEmoji[placeKind(dateKind: dateKind)] ?? "📍"
  }

  var afterDinner: String? {
    if let category, Self.drinks.contains(category) { return "drinks" }
    guard let emoji else { return nil }
    if Self.drinks.contains(emoji) { return "drinks" }
    return Self.sweets.contains(emoji) ? "dessert" : nil
  }
}

extension CityDate {
  public func stops(_ evening: Evening, reversed: Bool) -> [EveningStop]? {
    guard stops.indices.contains(evening.first), stops.indices.contains(evening.second) else { return nil }
    let pair = [stops[evening.first], stops[evening.second]]
    return reversed ? pair.reversed() : pair
  }

  public static func empty(city: String, kind: String) -> CityDate {
    CityDate(status: "no_anchor", city: city, kind: kind, stops: [], evenings: [])
  }

  public func holding(_ plan: SavedDatePlan) -> CityDate? {
    let kind = plan.kind ?? kind
    let options = kind == self.kind ? stops : []
    let pair = zip(plan.stops, plan.evening).map { saved, stop in
      options.first { $0.slot == stop.slot && saved.matches($0) } ?? stop
    }
    guard pair.count == 2, let first = pair.firstIndex(where: { $0.slot == "first" }),
      let second = pair.firstIndex(where: { $0.slot == "second" }) else { return nil }
    let others = options.filter { option in !pair.contains { $0.slot == option.slot && $0.isSameVenue(as: option) } }
    return CityDate(status: "ready", city: city, kind: kind, stops: pair + others, evenings: [Evening(first: first, second: second)],
      dependsOnTime: dependsOnTime)
  }

  public static func firstSlot(at position: Int, reversed: Bool) -> Bool { (position == 0) != reversed }

  public func evening(keeping shown: [EveningStop]) -> Evening? {
    func index(_ slot: String) -> Int? {
      guard let stop = shown.first(where: { $0.slot == slot }) else { return nil }
      return stops.firstIndex { $0.slot == slot && $0.isSameVenue(as: stop) }
    }
    let first = index("first"), second = index("second")
    if let first, let second, stops[first].pairs(with: stops[second]) { return Evening(first: first, second: second) }
    return evenings.first { $0.first == first } ?? evenings.first { $0.second == second }
  }

  public func canReverse(_ evening: Evening) -> Bool {
    guard !keepsOrder(evening) else { return false }
    return kind == "lowkey" || (stops.indices.contains(evening.second) && stops[evening.second].afterDinner == "drinks")
  }

  public func keepsOrder(_ evening: Evening) -> Bool {
    stops(evening, reversed: false)?.contains { $0.keepsOrder == true } == true
  }

  public func look(_ evening: Evening) -> DateLook {
    DateLook.forPlan(kind: kind, second: stops.indices.contains(evening.second) ? stops[evening.second] : nil)
  }
}

extension DateLook {
  static func forPlan(kind: String, second: EveningStop?) -> DateLook {
    if kind == "lowkey" { return DateLook(titleKey: "datePlan.titleWalk", cover: "plan-coffee") }
    switch second?.afterDinner {
    case "drinks": return DateLook(titleKey: "datePlan.titleDrinks", cover: "plan-dinner")
    case "dessert": return DateLook(titleKey: "datePlan.titleDessert", cover: "plan-dinner")
    default: return DateLook(titleKey: "datePlan.titleDinner", cover: "plan-dinner")
    }
  }
}

public enum DateInvite {
  public static func message(copy: Copy, city: String, when: String, stops: [String]) -> String {
    copy("datePlan.invite", ["city": city, "when": when, "stops": stops.enumerated().map { "\($0 + 1). \($1)" }.joined(separator: "\n")])
  }
}

extension SavedDatePlan {
  public var look: DateLook? {
    guard let kind else { return nil }
    return DateLook.forPlan(kind: kind, second: evening.first { $0.slot == "second" })
  }

  public var startsWithSecond: Bool { evening.first?.slot == "second" }

  public var firstSpot: DateStart? {
    guard let first = stops.first, first.itemId != nil, !startsWithSecond else { return nil }
    return DateStart(name: first.name, lat: first.lat, lng: first.lng, appleId: first.appleId)
  }

  public var evening: [EveningStop] {
    stops.enumerated().map { index, stop in
      EveningStop(slot: stop.slot ?? (index == 0 ? "first" : "second"), source: stop.itemId == nil ? "suggested" : "save", itemId: stop.itemId,
        name: stop.name, lat: stop.lat, lng: stop.lng, appleId: stop.appleId, area: stop.area, why: nil, category: stop.category)
    }
  }
}

extension Collection where Element == SavedDatePlan {
  public func holdsOtherOrder(of stops: [EveningStop], firstLocked: Bool) -> Bool {
    !firstLocked && !contains { $0.matches(stops) } && contains { $0.hasSamePlaces(stops) }
  }

  public func plan(holding stops: [EveningStop], at minute: Int?) -> SavedDatePlan? {
    first { $0.time?.minute == minute && $0.matches(stops) }
  }

  public func planToReplace(with stops: [EveningStop], at minute: Int?) -> SavedDatePlan? {
    plan(holding: stops, at: minute) ?? first { $0.time?.minute == minute && $0.hasSamePlaces(stops) }
      ?? plan(holding: stops, at: nil) ?? first { $0.time == nil && $0.hasSamePlaces(stops) }
  }
}

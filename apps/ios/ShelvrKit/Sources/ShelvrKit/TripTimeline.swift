import Foundation

public enum TripTravelMode: String, Sendable {
  case walk
  case drive
}

public struct TripLeg: Equatable, Sendable {
  public let minutes: Int
  public let km: Double
  public let mode: TripTravelMode
}

public struct TripTimelineStop: Identifiable, Sendable {
  public let stop: CityTrip.Stop
  public let leg: TripLeg?
  public let start: Int
  public let minutes: Int
  public let late: Bool
  public let wait: Int
  public let missed: Bool
  public var id: String { stop.id }
  public var end: Int { start + minutes }

  public func timeRange(locale: Locale) -> String {
    let from = Date(timeIntervalSince1970: TimeInterval((((start % 1440) + 1440) % 1440) * 60))
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .gmt
    let to = from.addingTimeInterval(TimeInterval(max(minutes, 0) * 60))
    guard !calendar.isDate(from, inSameDayAs: to) else {
      return (from..<to).formatted(Date.IntervalFormatStyle(date: .omitted, time: .shortened, locale: locale, calendar: calendar, timeZone: .gmt))
    }
    let clock = Date.FormatStyle(date: .omitted, time: .shortened, locale: locale, calendar: calendar, timeZone: .gmt)
    return "\(from.formatted(clock)) – \(to.formatted(clock))"
  }
}

public struct TripDayTimeline: Sendable {
  public let start: Int
  public let stops: [TripTimelineStop]
  public var km: Double { stops.compactMap(\.leg?.km).reduce(0, +) }
  public var lateCount: Int { stops.filter(\.late).count }
}

public enum TripTimeline {
  public static let defaultStart = 9 * 60
  public static let shownWait = 30
  static let afterMidnight = 6 * 60
  static let walkLimitKm = 1.5
  static let detour = 1.3
  static let walkKmh = 4.8
  static let driveKmh = 25.0
  static let driveOverhead = 5
  static let lastStart = 22 * 60 + 30
  static let lastNightStart = 24 * 60 + 30
  static let nightCategories: Set<String> = ["Nightlife", "Brewery", "Distillery", "MusicVenue"]
  static let slotOpens = ["lunch": 12 * 60, "dinner": 19 * 60, "evening": 18 * 60]
  static let categoryMinutes = [
    "Restaurant": 75, "FoodMarket": 45, "Cafe": 45, "Bakery": 30, "Nightlife": 90, "Brewery": 75,
    "Winery": 90, "Distillery": 60, "Museum": 120, "Landmark": 45, "NationalMonument": 60,
    "Castle": 90, "Fortress": 90, "Park": 60, "NationalPark": 180, "Hiking": 150, "Beach": 120,
    "Theater": 150, "MovieTheater": 150, "MusicVenue": 120, "Stadium": 150, "Zoo": 150,
    "Aquarium": 120, "Planetarium": 90, "Spa": 120, "AmusementPark": 240, "Store": 45,
  ]
  static let slotMinutes = ["lunch": 75, "dinner": 90]
  public static let durationChoices = [15, 30, 45, 60, 75, 90, 120, 150, 180, 240]

  public static func durationChoices(keeping minutes: Int?) -> [Int] {
    guard let minutes, minutes > 0, !durationChoices.contains(minutes) else { return durationChoices }
    return (durationChoices + [minutes]).sorted()
  }

  public static func distance(_ km: Double, locale: Locale) -> String {
    func text(_ length: Measurement<UnitLength>, _ usage: MeasurementFormatUnitUsage<UnitLength>) -> String {
      length.formatted(.measurement(width: .abbreviated, usage: usage, numberFormatStyle: .number.precision(.fractionLength(0...1))).locale(locale))
    }
    let exact = Measurement(value: km, unit: UnitLength.kilometers)
    let shown = text(exact, .road)
    let steps: [(unit: UnitLength, size: Double)] = [(.feet, 50), (.yards, 10), (.meters, 10)]
    guard let step = steps.first(where: { text(exact.converted(to: $0.unit), .asProvided) == shown }) else { return shown }
    let value = exact.converted(to: step.unit).value
    return text(Measurement(value: (value / step.size).rounded() * step.size, unit: step.unit), .asProvided)
  }

  public static func minutes(for stop: CityTrip.Stop) -> Int {
    if let set = stop.minutes, set > 0 { return set }
    return suggestedMinutes(for: stop)
  }

  public static func suggestedMinutes(for stop: CityTrip.Stop) -> Int {
    stop.category.flatMap { categoryMinutes[$0] } ?? stop.slot.flatMap { slotMinutes[$0] } ?? 60
  }

  public static func leg(from a: TripPoint, to b: TripPoint) -> TripLeg? {
    let straight = PlaceIdentity.km(a.lat, a.lng, b.lat, b.lng)
    guard straight >= 0.05 else { return nil }
    let road = straight * detour
    if straight <= walkLimitKm {
      return TripLeg(minutes: max(1, Int((road / walkKmh * 60).rounded(.up))), km: road, mode: .walk)
    }
    return TripLeg(minutes: Int((road / driveKmh * 60).rounded(.up)) + driveOverhead, km: road, mode: .drive)
  }

  public static func clock(_ text: String?) -> Int? {
    guard let text, text.count == 5, text[text.index(text.startIndex, offsetBy: 2)] == ":",
      let hours = Int(text.prefix(2)), let mins = Int(text.suffix(2)),
      (0..<24).contains(hours), (0..<60).contains(mins) else { return nil }
    return hours * 60 + mins
  }

  public static func text(_ minutes: Int) -> String {
    let day = ((minutes % 1440) + 1440) % 1440
    return String(format: "%02d:%02d", day / 60, day % 60)
  }

  public static func day(_ stops: [CityTrip.Stop], startsAt start: Int?, from stay: TripPoint?) -> TripDayTimeline {
    let first = start ?? defaultStart
    var now = first
    var previous = stay
    var shown: [TripTimelineStop] = []
    for stop in stops {
      let here = TripPoint(lat: stop.lat, lng: stop.lng)
      let travel = previous.flatMap { Self.leg(from: $0, to: here) }
      let arrival = now + (travel?.minutes ?? 0)
      let fixedAt = Self.clock(stop.time).map { $0 < afterMidnight && arrival - $0 > 12 * 60 ? $0 + 24 * 60 : $0 }
      let opens = fixedAt ?? stop.slot.flatMap { slotOpens[$0] } ?? 0
      let begins = max(arrival, opens)
      let length = Self.minutes(for: stop)
      let night = stop.category.map { nightCategories.contains($0) } ?? false
      shown.append(TripTimelineStop(stop: stop, leg: travel, start: begins, minutes: length,
        late: begins > (night ? lastNightStart : lastStart), wait: begins - arrival, missed: fixedAt.map { arrival > $0 } ?? false))
      now = begins + length
      previous = here
    }
    return TripDayTimeline(start: first, stops: shown)
  }
}

extension CityTrip {
  public func dayStart(_ day: Int) -> Int? {
    guard let starts = dayStarts, starts.indices.contains(day - 1) else { return nil }
    return TripTimeline.clock(starts[day - 1])
  }

  public func timeline(for day: Int) -> TripDayTimeline {
    TripTimeline.day(stops(on: day), startsAt: dayStart(day), from: stayPoint)
  }
}

extension CityTrip.Stop {
  public func mapPlace(in city: String) -> MapPlace {
    MapPlace(source: itemId.map { .saved(itemID: $0) } ?? .discover(placeID: "trip-stop:" + id, features: []),
      name: name, lat: lat, lng: lng, appleId: appleId, city: itemId == nil ? city : nil, category: category, cuisine: nil, kinds: [])
  }
}

import ConvexMobile
import Foundation

public struct CalendarTrip: Decodable, Equatable, Sendable {
  public let _id: String
  public let name: String?
  public let city: String
  public let startDate: String?
  public let dayCount: Int

  public init(_id: String, name: String?, city: String, startDate: String?, dayCount: Int) {
    self._id = _id
    self.name = name
    self.city = city
    self.startDate = startDate
    self.dayCount = dayCount
  }
}

public struct CalendarTripDay: Equatable, Sendable {
  public let trip: CalendarTrip
  public let day: Int
}

public struct SavedDatePlan: Decodable, Identifiable, Sendable {
  public struct Stop: Decodable, Sendable {
    public let name: String
    public let lat: Double
    public let lng: Double
    public let area: String?
    public private(set) var itemId: String? = nil
    public private(set) var appleId: String? = nil
  }

  public let _id: String
  public let city: String
  public let date: String
  public let stops: [Stop]
  public var listId: String? = nil
  public var time: SavedDateTime? = nil
  public var id: String { _id }

  public func matches(_ evening: [EveningStop]) -> Bool {
    stops.count == evening.count && zip(stops, evening).allSatisfy { $0.lat == $1.lat && $0.lng == $1.lng && $0.appleId == $1.appleId }
  }

  public func hasSamePlaces(_ evening: [EveningStop]) -> Bool {
    stops.map { Self.venue($0.lat, $0.lng, $0.appleId) }.sorted() == evening.map { Self.venue($0.lat, $0.lng, $0.appleId) }.sorted()
  }

  private static func venue(_ lat: Double, _ lng: Double, _ appleId: String?) -> String { "\(lat),\(lng),\(appleId ?? "")" }
}

extension Backend {
  public func calendarTrips(from: PlanDay, to: PlanDay) -> some AsyncSequence<[CalendarTrip], any Error> {
    query("tripPlannerData:listTripsStarting", with: ["from": from.key, "to": to.key], as: [CalendarTrip].self)
  }

  public func savedDatePlans(from: PlanDay, to: PlanDay) -> some AsyncSequence<[SavedDatePlan], any Error> {
    query("savedDatePlans:listDatePlansBetween", with: ["from": from.key, "to": to.key], as: [SavedDatePlan].self)
  }

  @discardableResult
  public func saveDatePlan(city: String, day: PlanDay, stops: [EveningStop], listID: String? = nil,
    time: SavedDateTime? = nil) async throws -> String {
    var args: [String: ConvexEncodable?] = ["city": city, "date": day.key, "stops": Self.dateStops(stops)]
    if let listID { args["listId"] = listID }
    if let time { args["time"] = time.arguments }
    return try await client.mutation("savedDatePlans:saveDatePlan", with: args)
  }

  public func updateDatePlan(_ id: String, day: PlanDay, stops: [EveningStop]? = nil, time: SavedDateTime? = nil,
    listID: String? = nil) async throws {
    try await client.mutation("savedDatePlans:updateDatePlan",
      with: Self.updateArguments(id, day: day, stops: stops, time: time, listID: listID))
  }

  nonisolated private static func updateArguments(_ id: String, day: PlanDay, stops: [EveningStop]?, time: SavedDateTime?,
    listID: String?) -> [String: ConvexEncodable?] {
    var args: [String: ConvexEncodable?] = ["planId": id, "date": day.key]
    if let stops { args["stops"] = dateStops(stops) }
    if let time { args["time"] = time.arguments }
    if let listID { args["listId"] = listID }
    return args
  }

  nonisolated private static func dateStops(_ stops: [EveningStop]) -> [ConvexEncodable?] {
    stops.map { stop in
      var fields: [String: ConvexEncodable?] = ["name": stop.name, "lat": stop.lat, "lng": stop.lng]
      if let appleId = stop.appleId { fields["appleId"] = appleId }
      if let itemId = stop.itemId { fields["itemId"] = itemId }
      if let area = stop.area { fields["area"] = area }
      return fields
    }
  }

  public func deleteDatePlan(_ id: String) async throws {
    try await client.mutation("savedDatePlans:deleteDatePlan", with: ["planId": id])
  }
}

public struct SavedDateTime: Decodable, Hashable, Sendable {
  public let minute: Int
  public let timeZone: String?

  public init(minute: Int, timeZone: String? = nil) {
    self.minute = minute
    self.timeZone = timeZone
  }

  var arguments: [String: ConvexEncodable?] {
    var fields: [String: ConvexEncodable?] = ["minute": Double(minute)]
    if let timeZone { fields["timeZone"] = timeZone }
    return fields
  }

  public func instant(on day: PlanDay) -> Date? {
    guard let zone = timeZone.flatMap(TimeZone.init(identifier:)) else { return nil }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    var parts = day.components
    parts.hour = minute / 60
    parts.minute = minute % 60
    return calendar.date(from: parts)
  }

  public func isElsewhere(than viewer: TimeZone, on day: PlanDay) -> Bool {
    guard let instant = instant(on: day), let zone = timeZone.flatMap(TimeZone.init(identifier:)) else { return false }
    return zone.secondsFromGMT(for: instant) != viewer.secondsFromGMT(for: instant)
  }
}

public struct PlanDay: Hashable, Comparable, Sendable {
  public let date: Date

  private static let utc: Calendar = {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC") ?? .gmt
    return calendar
  }()

  private init(utcMidnight date: Date) { self.date = date }

  public init?(_ key: String) {
    guard key.wholeMatch(of: /[0-9]{4}-[0-9]{2}-[0-9]{2}/) != nil else { return nil }
    let parts = key.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3 else { return nil }
    let components = DateComponents(year: parts[0], month: parts[1], day: parts[2])
    guard let date = Self.utc.date(from: components),
      Self.utc.dateComponents([.year, .month, .day], from: date) == components else { return nil }
    self.date = date
  }

  public init(_ day: Date, timeZone: TimeZone = .current) {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    let parts = calendar.dateComponents([.year, .month, .day], from: day)
    self.init(utcMidnight: Self.utc.date(from: parts) ?? day)
  }

  public static func today(timeZone: TimeZone = .current, now: Date = .now) -> PlanDay {
    PlanDay(now, timeZone: timeZone)
  }

  public func localDate(timeZone: TimeZone = .current) -> Date {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    var parts = Self.utc.dateComponents([.year, .month, .day], from: date)
    parts.hour = 12
    return calendar.date(from: parts) ?? date
  }

  var components: DateComponents { Self.utc.dateComponents([.year, .month, .day], from: date) }

  public var key: String {
    let parts = Self.utc.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
  }

  public var week: [PlanDay] {
    let offset = (Self.utc.component(.weekday, from: date) + 5) % 7
    return (0..<7).map { adding($0 - offset) }
  }

  public func adding(_ days: Int) -> PlanDay {
    PlanDay(utcMidnight: date.addingTimeInterval(TimeInterval(days) * 86_400))
  }

  public func days(since start: PlanDay) -> Int {
    Int((date.timeIntervalSince(start.date) / 86_400).rounded())
  }

  public func formatted(_ style: Date.FormatStyle) -> String {
    var style = style
    style.timeZone = .gmt
    return date.formatted(style)
  }

  public static func < (lhs: PlanDay, rhs: PlanDay) -> Bool { lhs.date < rhs.date }
}

public struct PlanAgenda: Sendable {
  public let trips: [CalendarTripDay]
  public let plans: [SavedDatePlan]
  public var isEmpty: Bool { trips.isEmpty && plans.isEmpty }
  public var city: String? { trips.first?.trip.city ?? plans.first?.city }
}

public enum PlanCalendar {
  public static let longestTrip = 15

  public static func tripRange(for week: [PlanDay]) -> (from: PlanDay, to: PlanDay)? {
    guard let first = week.first, let last = week.last else { return nil }
    return (first.adding(-(longestTrip - 1)), last)
  }

  public static func trips(on day: PlanDay, in trips: [CalendarTrip]) -> [CalendarTripDay] {
    trips.compactMap { trip in
      guard let start = trip.startDate.flatMap(PlanDay.init) else { return nil }
      let offset = day.days(since: start)
      guard offset >= 0, offset < trip.dayCount else { return nil }
      return CalendarTripDay(trip: trip, day: offset + 1)
    }
    .sorted { ($0.trip.startDate ?? "", $0.trip._id) < ($1.trip.startDate ?? "", $1.trip._id) }
  }

  public static func agenda(for day: PlanDay, trips: [CalendarTrip], plans: [SavedDatePlan]) -> PlanAgenda {
    PlanAgenda(trips: self.trips(on: day, in: trips), plans: plans.filter { $0.date == day.key })
  }
}

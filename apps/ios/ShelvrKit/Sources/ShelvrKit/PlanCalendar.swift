import ConvexMobile
import Foundation
import ShelvrInbox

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

  public var title: String { name ?? city }
  public var days: ClosedRange<PlanDay>? { PlanDay.span(from: startDate, count: dayCount) }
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
    public private(set) var category: String? = nil
    public private(set) var slot: String? = nil

    func matches(_ other: EveningStop) -> Bool {
      guard lat == other.lat, lng == other.lng else { return false }
      if let mine = Self.storedAppleId(appleId), let theirs = Self.storedAppleId(other.appleId) { return mine == theirs }
      return Self.serverTidy(name, max: 80) == Self.serverTidy(other.name, max: 80)
    }

    private static let serverSpaces: Set<UInt16> = [
      0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005,
      0x2006, 0x2007, 0x2008, 0x2009, 0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF,
    ]

    static func serverTidy(_ text: String, max: Int) -> [UInt16] {
      let words = text.utf16.split { serverSpaces.contains($0) }
      var units = Array(words.joined(separator: [0x20]).prefix(max))
      while units.last == 0x20 { units.removeLast() }
      return units
    }

    private static func storedAppleId(_ id: String?) -> [UInt16]? {
      guard let id else { return nil }
      let tidy = serverTidy(id, max: 100)
      return tidy.isEmpty ? nil : tidy
    }
  }

  public let _id: String
  public let city: String
  public let date: String
  public let stops: [Stop]
  public private(set) var listId: String? = nil
  public private(set) var kind: String? = nil
  public private(set) var time: SavedDateTime? = nil
  public var id: String { _id }

  public func matches(_ evening: [EveningStop]) -> Bool {
    stops.count == evening.count && zip(stops, evening).allSatisfy { $0.matches($1) }
  }

  public func hasSamePlaces(_ evening: [EveningStop]) -> Bool {
    var remaining = evening
    for stop in stops {
      guard let index = remaining.firstIndex(where: stop.matches) else { return false }
      remaining.remove(at: index)
    }
    return remaining.isEmpty
  }
}

extension EveningStop {
  var savedFields: [String: ConvexEncodable?] {
    var fields: [String: ConvexEncodable?] = ["name": name, "lat": lat, "lng": lng, "slot": slot]
    if let appleId { fields["appleId"] = appleId }
    if let itemId { fields["itemId"] = itemId }
    if let area { fields["area"] = area }
    if let category { fields["category"] = category }
    return fields
  }
}

extension Backend {
  public func calendarTrips(from: PlanDay, to: PlanDay) -> some AsyncSequence<[CalendarTrip], any Error> {
    query("tripPlannerData:listTripsStarting", with: ["from": from.key, "to": to.key], as: [CalendarTrip].self)
  }

  public func savedDatePlans(from: PlanDay, to: PlanDay) -> some AsyncSequence<[SavedDatePlan], any Error> {
    query("savedDatePlans:listDatePlansBetween", with: ["from": from.key, "to": to.key], as: [SavedDatePlan].self)
  }

  public func saveDatePlan(city: String, day: PlanDay, stops: [EveningStop], kind: String, listID: String?,
    time: SavedDateTime?, replacing plan: SavedDatePlan?) async throws -> String {
    let edit: [String: ConvexEncodable?] = ["stops": stops.map { $0.savedFields as ConvexEncodable? }, "kind": kind]
    if let plan { return try await updateDatePlan(plan, day: day, edit: edit, time: time) }
    var args = edit
    args["city"] = city
    args["date"] = day.key
    if let listID { args["listId"] = listID }
    if let time { args["time"] = time.arguments }
    return try await client.mutation("savedDatePlans:saveDatePlan", with: args)
  }

  public func moveDatePlan(_ plan: SavedDatePlan, day: PlanDay, time: SavedDateTime?) async throws -> String {
    try await updateDatePlan(plan, day: day, edit: nil, time: time)
  }

  private func updateDatePlan(_ plan: SavedDatePlan, day: PlanDay, edit: sending [String: ConvexEncodable?]?,
    time: SavedDateTime?) async throws -> String {
    var args: [String: ConvexEncodable?] = ["planId": plan.id, "date": day.key]
    if let edit { args["edit"] = edit }
    if let time { args["time"] = time.arguments }
    return try await client.mutation("savedDatePlans:updateDatePlan", with: args)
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

  public static func span(from start: String?, count: Int) -> ClosedRange<PlanDay>? {
    guard let first = start.flatMap(PlanDay.init) else { return nil }
    return first...first.adding(max(0, count - 1))
  }
}

extension ClosedRange where Bound == PlanDay {
  public func compactText(locale: String) -> String {
    let style = Date.IntervalFormatStyle(date: .abbreviated, time: .omitted, locale: Locale(identifier: locale),
      calendar: Calendar(identifier: .gregorian), timeZone: .gmt)
    return (lowerBound.date..<upperBound.date).formatted(style)
  }

  public func text(_ copy: Copy, today: PlanDay = .today()) -> String {
    let thisYear = [lowerBound, upperBound].allSatisfy { $0.components.year == today.components.year }
    let day = Date.FormatStyle.dateTime.month(.abbreviated).day().locale(Locale(identifier: copy.locale))
    let style = thisYear ? day : day.year()
    return copy("tripPlanner.dateRange", ["start": lowerBound.formatted(style), "end": upperBound.formatted(style)])
  }
}

public struct PlanAgenda: Sendable {
  public let trips: [CalendarTripDay]
  public let plans: [SavedDatePlan]
  public var isEmpty: Bool { trips.isEmpty && plans.isEmpty }
  public var city: String? { trips.first?.trip.city ?? plans.first?.city }

  public func showsDates(of tripDay: CalendarTripDay) -> Bool {
    trips.contains { $0.trip._id != tripDay.trip._id && $0.trip.title == tripDay.trip.title }
  }

  public func label(of tripDay: CalendarTripDay, copy: Copy, today: PlanDay = .today()) -> String {
    let range = showsDates(of: tripDay) ? tripDay.trip.days?.text(copy, today: today) : nil
    return [tripDay.trip.title, range].compactMap { $0 }.joined(separator: " · ")
  }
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
    .sorted { ($0.day, $0.trip._id) < ($1.day, $1.trip._id) }
  }

  public static func agenda(for day: PlanDay, trips: [CalendarTrip], plans: [SavedDatePlan]) -> PlanAgenda {
    PlanAgenda(trips: self.trips(on: day, in: trips), plans: plans.filter { $0.date == day.key })
  }
}

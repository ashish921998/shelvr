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
  }

  public let _id: String
  public let city: String
  public let date: String
  public let stops: [Stop]
  public var id: String { _id }
}

extension Backend {
  public func calendarTrips(from: String, to: String) -> some AsyncSequence<[CalendarTrip], any Error> {
    query("tripPlannerData:listTripsStarting", with: ["from": from, "to": to], as: [CalendarTrip].self)
  }

  public func savedDatePlans(from: String, to: String) -> some AsyncSequence<[SavedDatePlan], any Error> {
    query("savedDatePlans:listDatePlansBetween", with: ["from": from, "to": to], as: [SavedDatePlan].self)
  }

  public func saveDatePlan(city: String, date: String, stops: [EveningStop], listID: String? = nil) async throws {
    let stops: [ConvexEncodable?] = stops.map { stop in
      var fields: [String: ConvexEncodable?] = ["name": stop.name, "lat": stop.lat, "lng": stop.lng]
      if let appleId = stop.appleId { fields["appleId"] = appleId }
      if let itemId = stop.itemId { fields["itemId"] = itemId }
      if let area = stop.area { fields["area"] = area }
      return fields
    }
    var args: [String: ConvexEncodable?] = ["city": city, "date": date, "stops": stops]
    if let listID { args["listId"] = listID }
    let _: String = try await client.mutation("savedDatePlans:saveDatePlan", with: args)
  }
}

public enum PlanCalendar {
  public static let longestTrip = 15

  private static let keyCalendar: Calendar = {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC") ?? .gmt
    return calendar
  }()

  public static func key(_ date: Date, timeZone: TimeZone = .current) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    let parts = calendar.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
  }

  public static func date(_ key: String) -> Date? {
    guard key.wholeMatch(of: /[0-9]{4}-[0-9]{2}-[0-9]{2}/) != nil else { return nil }
    let parts = key.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3 else { return nil }
    let components = DateComponents(year: parts[0], month: parts[1], day: parts[2])
    guard let date = keyCalendar.date(from: components),
      keyCalendar.dateComponents([.year, .month, .day], from: date) == components else { return nil }
    return date
  }

  public static func adding(_ days: Int, to key: String) -> String? {
    guard let start = date(key), let moved = keyCalendar.date(byAdding: .day, value: days, to: start) else { return nil }
    return Self.key(moved, timeZone: keyCalendar.timeZone)
  }

  public static func week(containing day: String) -> [String] {
    guard let start = date(day) else { return [] }
    let weekday = keyCalendar.component(.weekday, from: start)
    let offset = (weekday + 5) % 7
    return (0..<7).compactMap { adding($0 - offset, to: day) }
  }

  public static func tripRange(for week: [String]) -> (from: String, to: String)? {
    guard let first = week.first, let last = week.last, let from = adding(-(longestTrip - 1), to: first) else { return nil }
    return (from, last)
  }

  public static func trips(on day: String, in trips: [CalendarTrip]) -> [CalendarTripDay] {
    guard let target = date(day) else { return [] }
    return trips.compactMap { trip in
      guard let startKey = trip.startDate, let start = date(startKey),
        let offset = keyCalendar.dateComponents([.day], from: start, to: target).day,
        offset >= 0, offset < trip.dayCount else { return nil }
      return CalendarTripDay(trip: trip, day: offset + 1)
    }
    .sorted { ($0.trip.startDate ?? "", $0.trip._id) < ($1.trip.startDate ?? "", $1.trip._id) }
  }
}

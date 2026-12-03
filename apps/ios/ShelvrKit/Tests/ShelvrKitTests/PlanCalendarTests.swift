import Foundation
import Testing
@testable import ShelvrKit

@Test func weeksRunMondayToSundayAcrossMonthAndYearEnds() {
  #expect(PlanCalendar.week(containing: "2026-12-03") == ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"])
  #expect(PlanCalendar.week(containing: "2027-01-03") == ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"])
  #expect(PlanCalendar.week(containing: "2026-11-30").first == "2026-11-30")
}

@Test func invalidDayKeysAreRejected() {
  #expect(PlanCalendar.date("2026-02-30") == nil)
  #expect(PlanCalendar.date("2026-13-01") == nil)
  #expect(PlanCalendar.date("soon") == nil)
  #expect(PlanCalendar.date("2026-1-5") == nil)
  #expect(PlanCalendar.date("02026-01-05") == nil)
  #expect(PlanCalendar.week(containing: "2026-02-30").isEmpty)
}

@Test func theTripQueryReachesBackFarEnoughForTheLongestTrip() throws {
  let week = PlanCalendar.week(containing: "2026-12-03")
  let range = try #require(PlanCalendar.tripRange(for: week))
  #expect(range.from == "2026-11-16")
  #expect(range.to == "2026-12-06")
  let longest = CalendarTrip(_id: "t", name: nil, city: "Rome", startDate: range.from, dayCount: PlanCalendar.longestTrip)
  #expect(PlanCalendar.trips(on: week[0], in: [longest]).map(\.day) == [PlanCalendar.longestTrip])
}

@Test func aTripCoversItsDaysOnlyAndNumbersThemFromOne() {
  let lisbon = CalendarTrip(_id: "a", name: "Lisbon", city: "Lisbon", startDate: "2026-11-29", dayCount: 3)
  let undated = CalendarTrip(_id: "b", name: nil, city: "Rome", startDate: nil, dayCount: 2)
  let trips = [lisbon, undated]
  #expect(PlanCalendar.trips(on: "2026-11-28", in: trips).isEmpty)
  #expect(PlanCalendar.trips(on: "2026-11-29", in: trips) == [CalendarTripDay(trip: lisbon, day: 1)])
  #expect(PlanCalendar.trips(on: "2026-12-01", in: trips) == [CalendarTripDay(trip: lisbon, day: 3)])
  #expect(PlanCalendar.trips(on: "2026-12-02", in: trips).isEmpty)
}

@Test func dayKeysFollowTheGivenCalendarsTimeZone() throws {
  let tokyo = try #require(TimeZone(identifier: "Asia/Tokyo"))
  let lateUTC = try #require(ISO8601DateFormatter().date(from: "2026-12-03T20:00:00Z"))
  #expect(PlanCalendar.key(lateUTC, timeZone: tokyo) == "2026-12-04")
}

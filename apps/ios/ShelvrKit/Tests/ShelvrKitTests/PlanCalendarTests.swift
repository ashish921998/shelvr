import Foundation
import Testing
@testable import ShelvrInbox
@testable import ShelvrKit

private func day(_ key: String) throws -> PlanDay { try #require(PlanDay(key)) }

@Test func weeksRunMondayToSundayAcrossMonthAndYearEnds() throws {
  #expect(try day("2026-12-03").week.map(\.key) == ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"])
  #expect(try day("2027-01-03").week.map(\.key) == ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"])
  #expect(try day("2026-11-30").week.first?.key == "2026-11-30")
}

@Test func aPickedDayKeepsItsKeyAcrossClockChanges() throws {
  for zone in ["America/New_York", "America/Havana", "Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kolkata"] {
    let timeZone = try #require(TimeZone(identifier: zone))
    for key in ["2026-03-08", "2026-03-29", "2026-10-25", "2026-11-01", "2028-02-29", "2026-12-31"] {
      let day = try #require(PlanDay(key))
      #expect(PlanDay(day.localDate(timeZone: timeZone), timeZone: timeZone) == day)
    }
  }
}

@Test func invalidDayKeysAreRejected() {
  #expect(PlanDay("2026-02-30") == nil)
  #expect(PlanDay("2026-13-01") == nil)
  #expect(PlanDay("soon") == nil)
  #expect(PlanDay("2026-12") == nil)
  #expect(PlanDay("2026-1-5") == nil)
  #expect(PlanDay("02026-01-05") == nil)
}

@Test func aDayKeepsItsKeyAndOrdersByDate() throws {
  #expect(try day("2026-12-03").key == "2026-12-03")
  #expect(try day("2026-12-31").adding(1).key == "2027-01-01")
  #expect(try day("2027-03-01").adding(-1).key == "2027-02-28")
  #expect(try day("2026-12-03") < day("2026-12-04"))
  #expect(try day("2026-12-05").days(since: day("2026-11-29")) == 6)
}

@Test func theTripQueryReachesBackFarEnoughForTheLongestTrip() throws {
  let week = try day("2026-12-03").week
  let range = try #require(PlanCalendar.tripRange(for: week))
  #expect(range.from.key == "2026-11-16")
  #expect(range.to.key == "2026-12-06")
  let longest = CalendarTrip(_id: "t", name: nil, city: "Rome", startDate: range.from.key, dayCount: PlanCalendar.longestTrip)
  #expect(PlanCalendar.trips(on: week[0], in: [longest]).map(\.day) == [PlanCalendar.longestTrip])
}

@Test func aTripCoversItsDaysOnlyAndNumbersThemFromOne() throws {
  let lisbon = CalendarTrip(_id: "a", name: "Lisbon", city: "Lisbon", startDate: "2026-11-29", dayCount: 3)
  let undated = CalendarTrip(_id: "b", name: nil, city: "Rome", startDate: nil, dayCount: 2)
  let trips = [lisbon, undated]
  #expect(PlanCalendar.trips(on: try day("2026-11-28"), in: trips).isEmpty)
  #expect(PlanCalendar.trips(on: try day("2026-11-29"), in: trips) == [CalendarTripDay(trip: lisbon, day: 1)])
  #expect(PlanCalendar.trips(on: try day("2026-12-01"), in: trips) == [CalendarTripDay(trip: lisbon, day: 3)])
  #expect(PlanCalendar.trips(on: try day("2026-12-02"), in: trips).isEmpty)
}

@Test func todayFollowsTheGivenTimeZone() throws {
  let tokyo = try #require(TimeZone(identifier: "Asia/Tokyo"))
  let losAngeles = try #require(TimeZone(identifier: "America/Los_Angeles"))
  let lateUTC = try #require(ISO8601DateFormatter().date(from: "2026-12-03T20:00:00Z"))
  #expect(PlanDay.today(timeZone: tokyo, now: lateUTC).key == "2026-12-04")
  #expect(PlanDay.today(timeZone: losAngeles, now: lateUTC).key == "2026-12-03")
  #expect(PlanDay.today(timeZone: tokyo, now: lateUTC) == (try day("2026-12-04")))
  let santiago = try #require(TimeZone(identifier: "America/Santiago"))
  let springForward = try #require(ISO8601DateFormatter().date(from: "2026-09-06T12:00:00Z"))
  #expect(PlanDay.today(timeZone: santiago, now: springForward) == (try day("2026-09-06")))
}

private func plan(_ id: String, on date: String, stops: [(Double, Double)]) -> SavedDatePlan {
  SavedDatePlan(_id: id, city: "Barcelona", date: date, stops: stops.map { .init(name: "Stop", lat: $0.0, lng: $0.1, area: nil) })
}

private func stop(_ lat: Double, _ lng: Double) -> EveningStop {
  EveningStop(slot: "first", source: "saved", itemId: nil, name: "Stop", lat: lat, lng: lng, appleId: nil, area: nil, why: nil)
}

@Test func anAgendaHoldsTheDaysTripsAndPlansOnly() throws {
  let lisbon = CalendarTrip(_id: "a", name: "Lisbon", city: "Lisbon", startDate: "2026-12-04", dayCount: 2)
  let plans = [plan("p1", on: "2026-12-05", stops: []), plan("p2", on: "2026-12-06", stops: [])]
  let saturday = PlanCalendar.agenda(for: try day("2026-12-05"), trips: [lisbon], plans: plans)
  #expect(saturday.trips == [CalendarTripDay(trip: lisbon, day: 2)])
  #expect(saturday.plans.map(\.id) == ["p1"])
  #expect(!saturday.isEmpty)
  #expect(PlanCalendar.agenda(for: try day("2026-12-07"), trips: [lisbon], plans: plans).isEmpty)
}

@Test func aDayTakesItsCityFromATripBeforeAPlan() throws {
  let lisbon = CalendarTrip(_id: "a", name: "Lisbon", city: "Lisbon", startDate: "2026-12-04", dayCount: 2)
  let plans = [plan("p1", on: "2026-12-05", stops: []), plan("p2", on: "2026-12-06", stops: [])]
  #expect(PlanCalendar.agenda(for: try day("2026-12-05"), trips: [lisbon], plans: plans).city == "Lisbon")
  #expect(PlanCalendar.agenda(for: try day("2026-12-06"), trips: [lisbon], plans: plans).city == "Barcelona")
  #expect(PlanCalendar.agenda(for: try day("2026-12-07"), trips: [lisbon], plans: plans).city == nil)
}

@Test func aSavedPlanMatchesAnEveningByItsStopsPlaces() {
  let saved = plan("p", on: "2026-12-05", stops: [(41.39, 2.17), (41.40, 2.18)])
  #expect(saved.matches([stop(41.39, 2.17), stop(41.40, 2.18)]))
  #expect(!saved.matches([stop(41.40, 2.18), stop(41.39, 2.17)]))
  #expect(saved.hasSamePlaces([stop(41.40, 2.18), stop(41.39, 2.17)]))
  #expect(!saved.hasSamePlaces([stop(41.39, 2.17), stop(41.41, 2.18)]))
  #expect(!saved.matches([stop(41.39, 2.17), stop(41.41, 2.18)]))
  #expect(!saved.matches([stop(41.39, 2.17)]))
}

@Test func overlappingTripsListTheirDaysInOrder() throws {
  let earlier = CalendarTrip(_id: "z", name: "Miami trip", city: "Miami", startDate: "2026-12-21", dayCount: 2)
  let later = CalendarTrip(_id: "a", name: "Miami trip", city: "Miami", startDate: "2026-12-22", dayCount: 2)
  #expect(PlanCalendar.trips(on: try day("2026-12-22"), in: [earlier, later]).map(\.day) == [1, 2])
  #expect(PlanCalendar.trips(on: try day("2026-12-22"), in: [later, earlier]).map(\.trip._id) == ["a", "z"])
}

@Test func tripsWithTheSameNameOnADayShowTheirDates() throws {
  let first = CalendarTrip(_id: "a", name: nil, city: "Miami", startDate: "2026-12-21", dayCount: 2)
  let second = CalendarTrip(_id: "b", name: nil, city: "Miami", startDate: "2026-12-22", dayCount: 2)
  let lisbon = CalendarTrip(_id: "c", name: "Lisbon", city: "Lisbon", startDate: "2026-12-22", dayCount: 1)
  let both = PlanCalendar.agenda(for: try day("2026-12-22"), trips: [first, second, lisbon], plans: [])
  #expect(both.trips.filter(both.showsDates).map(\.trip._id) == ["b", "a"])
  let alone = PlanCalendar.agenda(for: try day("2026-12-23"), trips: [first, second, lisbon], plans: [])
  #expect(alone.trips.filter(alone.showsDates).isEmpty)

  let copy = Copy(locale: "en", messages: ["tripPlanner.dateRange": "%{start} – %{end}"])
  let thisYear = try #require(PlanDay("2026-06-01"))
  let lisbonEarly = CalendarTrip(_id: "d", name: nil, city: "Lisbon", startDate: "2026-12-21", dayCount: 3)
  let lisbonLate = CalendarTrip(_id: "e", name: nil, city: "Lisbon", startDate: "2026-12-22", dayCount: 2)
  let pairs = PlanCalendar.agenda(for: try day("2026-12-22"), trips: [first, second, lisbonEarly, lisbonLate], plans: [])
  let labels = pairs.trips.map { pairs.label(of: $0, copy: copy, today: thisYear) }
  #expect(Set(labels).count == 4)
  #expect(labels.contains("Lisbon · Dec 22 – Dec 23") && labels.contains("Miami · Dec 22 – Dec 23"))
  #expect(alone.label(of: try #require(alone.trips.first), copy: copy, today: thisYear) == alone.trips.first?.trip.title)
}

@Test func aTripSpansItsDaysAndNamesThem() throws {
  let copy = Copy(locale: "en", messages: ["tripPlanner.dateRange": "%{start} – %{end}"])
  let trip = CalendarTrip(_id: "a", name: nil, city: "Miami", startDate: "2026-12-30", dayCount: 3)
  #expect(trip.days?.lowerBound.key == "2026-12-30")
  #expect(trip.days?.upperBound.key == "2027-01-01")
  let thisYear = try #require(PlanDay("2026-06-01"))
  #expect(trip.days?.text(copy, today: thisYear) == "Dec 30, 2026 – Jan 1, 2027")
  #expect(PlanDay.span(from: "2026-12-21", count: 2)?.text(copy, today: thisYear) == "Dec 21 – Dec 22")
  #expect(PlanDay.span(from: "2027-12-21", count: 2)?.text(copy, today: thisYear) == "Dec 21, 2027 – Dec 22, 2027")
  #expect(PlanDay.span(from: "2026-12-30", count: 0)?.upperBound.key == "2026-12-30")
  #expect(PlanDay.span(from: nil, count: 2) == nil)
  #expect(PlanDay.span(from: "not a day", count: 2) == nil)
}

@Test func aTripListRangeSharesItsMonthAndYear() {
  #expect(PlanDay.span(from: "2026-12-22", count: 2)?.compactText(locale: "en") == "Dec 22\u{2009}–\u{2009}23, 2026")
  #expect(PlanDay.span(from: "2026-12-30", count: 3)?.compactText(locale: "en") == "Dec 30, 2026\u{2009}–\u{2009}Jan 1, 2027")
  #expect(PlanDay.span(from: "2026-12-22", count: 1)?.compactText(locale: "en") == "Dec 22, 2026")
}

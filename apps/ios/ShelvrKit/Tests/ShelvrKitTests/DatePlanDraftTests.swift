import Foundation
import Testing
@testable import ShelvrInbox
@testable import ShelvrKit

private let utc = TimeZone(identifier: "UTC") ?? .gmt

private func at(_ time: String, on key: String = "2026-12-15") throws -> Date {
  let formatter = ISO8601DateFormatter()
  return try #require(formatter.date(from: "\(key)T\(time):00Z"))
}

private func day(_ key: String) throws -> PlanDay { try #require(PlanDay(key)) }

private func stop(_ slot: String, _ name: String, category: String? = nil, source: String = "save", lat: Double = 25.77) -> String {
  let category = category.map { #","category":"\#($0)""# } ?? ""
  return #"{"slot":"\#(slot)","source":"\#(source)","name":"\#(name)","lat":\#(lat),"lng":-80.2\#(category)}"#
}

private func plan(kind: String, _ stops: [String]) throws -> CityDate {
  let json = #"{"status":"ready","city":"Miami","kind":"\#(kind)","stops":[\#(stops.joined(separator: ","))],"evenings":[{"first":0,"second":1}]}"#
  return try JSONDecoder().decode(CityDate.self, from: Data(json.utf8))
}

@Test func opensOnDinnerInTheEveningOrAnotherDayAndCoffeeEarlierToday() throws {
  let today = try day("2026-12-15")
  #expect(DateAsk.suggested(by: .all, day: today, now: try at("18:00"), timeZone: utc) == .classic)
  #expect(DateAsk.suggested(by: .all, day: today, now: try at("09:00"), timeZone: utc) == .lowkey)
  #expect(DateAsk.suggested(by: .all, day: try day("2026-12-19"), now: try at("09:00"), timeZone: utc) == .classic)
}

@Test func opensOnlyOnAKindTheSavesCanMake() throws {
  let today = try day("2026-12-15")
  #expect(DateAsk.suggested(by: .only(["lowkey"]), day: today, now: try at("20:00"), timeZone: utc) == .lowkey)
  #expect(DateAsk.suggested(by: .only([]), day: today, now: try at("20:00"), timeZone: utc) == nil)
  #expect(DateAsk.suggested(by: .loading, day: today, now: try at("20:00"), timeZone: utc) == nil)
}

@Test func plansForTomorrowOnceTheEveningIsNearlyOver() throws {
  #expect(DateClock.defaultDay(now: try at("21:59"), timeZone: utc).key == "2026-12-15")
  #expect(DateClock.defaultDay(now: try at("22:00"), timeZone: utc).key == "2026-12-16")
}

@Test func suggestsTheUsualStartOrTheNextHalfHourThatHasNotPassed() throws {
  let today = try day("2026-12-15")
  #expect(DateClock.suggestedStart(kind: "classic", on: today, now: try at("12:00"), timeZone: utc) == 19 * 60)
  #expect(DateClock.suggestedStart(kind: "lowkey", on: today, now: try at("08:00"), timeZone: utc) == 10 * 60)
  #expect(DateClock.suggestedStart(kind: "lowkey", on: today, now: try at("14:10"), timeZone: utc) == 15 * 60)
  #expect(DateClock.suggestedStart(kind: "classic", on: today, now: try at("19:00"), timeZone: utc) == 19 * 60 + 30)
  #expect(DateClock.suggestedStart(kind: "classic", on: today, now: try at("22:50"), timeZone: utc) == 23 * 60)
  #expect(DateClock.suggestedStart(kind: "classic", on: try day("2026-12-16"), now: try at("21:50"), timeZone: utc) == 19 * 60)
}

@Test func reversingChangesOnlyTheOrderShownAndTheSlotEachPositionSwaps() throws {
  let date = try plan(kind: "classic", [stop("first", "Sanguich"), stop("second", "Azucar")])
  let evening = Evening(first: 0, second: 1)
  #expect(date.stops(evening, reversed: false)?.map(\.name) == ["Sanguich", "Azucar"])
  #expect(date.stops(evening, reversed: true)?.map(\.name) == ["Azucar", "Sanguich"])
  #expect(CityDate.firstSlot(at: 0, reversed: false) && !CityDate.firstSlot(at: 1, reversed: false))
  #expect(!CityDate.firstSlot(at: 0, reversed: true) && CityDate.firstSlot(at: 1, reversed: true))
  #expect(date.stops(Evening(first: 0, second: 9), reversed: false) == nil)
}

@Test(arguments: [
  ("Nightlife", "Bar Nancy", "datePlan.titleDrinks"),
  (nil, "Azucar Ice Cream", "datePlan.titleDessert"),
  ("Bakery", "Zak", "datePlan.titleDessert"),
  (nil, "Somewhere", "datePlan.titleDinner"),
] as [(String?, String, String)])
func titlesADinnerByWhatComesAfter(category: String?, name: String, title: String) throws {
  let date = try plan(kind: "classic", [stop("first", "Sanguich", category: "Restaurant"), stop("second", name, category: category)])
  #expect(date.look(Evening(first: 0, second: 1)) == DateLook(titleKey: title, cover: "plan-dinner"))
}

@Test func titlesALowKeyDateAsCoffeeAndAWalk() throws {
  let date = try plan(kind: "lowkey", [stop("first", "Panther", category: "Cafe"), stop("second", "Bayfront", category: "Park")])
  #expect(date.look(Evening(first: 0, second: 1)) == DateLook(titleKey: "datePlan.titleWalk", cover: "plan-coffee"))
}

@Test func drawsAStopFromItsCategoryThenItsNameThenItsSlot() throws {
  let date = try plan(kind: "classic", [stop("first", "Joe's Pizza"), stop("second", "Somewhere"), stop("second", "Bayfront", category: "Park")])
  #expect(date.stops[0].artwork(dateKind: "classic") == "🍕")
  #expect(date.stops[1].placeKind(dateKind: "classic") == .dateNight)
  #expect(date.stops[2].placeKind(dateKind: "lowkey") == .activities)
  #expect(date.stops[2].artwork(dateKind: "lowkey") == "🌳")
}

@Test func aSavedDateMatchesOnlyInItsOrderButKnowsTheSamePlacesReversed() throws {
  let date = try plan(kind: "classic", [stop("first", "A", lat: 1), stop("second", "B", lat: 2), stop("second", "C", lat: 3)])
  let saved = SavedDatePlan(_id: "p", city: "Miami", date: "2026-12-19", stops: [
    .init(name: "B", lat: 2, lng: -80.2, area: nil), .init(name: "A", lat: 1, lng: -80.2, area: nil),
  ])
  let evening = Evening(first: 0, second: 1)
  #expect(!saved.matches(try #require(date.stops(evening, reversed: false))))
  #expect(saved.matches(try #require(date.stops(evening, reversed: true))))
  #expect(saved.hasSamePlaces(try #require(date.stops(evening, reversed: false))))
  #expect(!saved.matches(try #require(date.stops(Evening(first: 0, second: 2), reversed: false))))
  let json = #"{"_id":"q","city":"Miami","date":"2026-12-19","stops":[{"name":"A","lat":1,"lng":-80.2,"appleId":"X"},{"name":"B","lat":2,"lng":-80.2}]}"#
  let otherVenue = try JSONDecoder().decode(SavedDatePlan.self, from: Data(json.utf8))
  #expect(!otherVenue.matches(try #require(date.stops(evening, reversed: false))))
  #expect(!otherVenue.hasSamePlaces(try #require(date.stops(evening, reversed: false))))
}

@Test func theInvitationNamesTheCityTheTimeAndTheStopsInOrder() {
  let copy = Copy(locale: "en", messages: ["datePlan.invite": "A date in %{city}?\n%{when}\n\n%{stops}"])
  #expect(DateInvite.message(copy: copy, city: "Miami", when: "Saturday, December 19 · 7:00 PM", stops: ["Azucar", "Sanguich"])
    == "A date in Miami?\nSaturday, December 19 · 7:00 PM\n\n1. Azucar\n2. Sanguich")
}

@Test func aSavedDateReopensWithoutThePaywallAndCalendarKeepsItsDay() throws {
  let saved = SavedDatePlan(_id: "p1", city: "Miami", date: "2026-12-19", stops: [])
  let link = AppLink.savedDate(saved)
  #expect(link == AppLink("/date-plan?city=Miami&date=2026-12-19&saved=p1"))
  #expect(PlanRoutes.savedDateID(link) == "p1")
  #expect(PlanRoutes.proPlacement(link) == nil)
  #expect(PlanRoutes.proPlacement(AppLink.datePlan(city: "Miami")) == "make_plan")
  #expect(AppLink.calendar(try day("2026-12-19")) == AppLink("/calendar?date=2026-12-19"))
  #expect(AppLink.calendar(try day("2026-12-19"), city: "Austin") == AppLink("/calendar?city=Austin&date=2026-12-19"))
  #expect(AppLink.plan(.evening(nil), city: "Miami") == AppLink("/date-plan?city=Miami"))
}

@Test func aSavedStopKeepsTheSaveItCameFrom() throws {
  let json = #"{"_id":"p","city":"Miami","date":"2026-12-19","stops":[{"name":"A","lat":1,"lng":2,"itemId":"i1"},{"name":"B","lat":1,"lng":2}]}"#
  let plan = try JSONDecoder().decode(SavedDatePlan.self, from: Data(json.utf8))
  #expect(plan.stops.map(\.itemId) == ["i1", nil])
}

@Test func anEditPlansAroundASavedFirstStopAndAMoveKeepsEveryStop() throws {
  let json = #"{"_id":"p","city":"Miami","date":"2026-12-19","stops":[{"name":"A","lat":1,"lng":2,"itemId":"i1","appleId":"I1"},{"name":"B","lat":3,"lng":4,"area":"Wynwood"}]}"#
  let plan = try JSONDecoder().decode(SavedDatePlan.self, from: Data(json.utf8))
  #expect(plan.firstSpot == DateStart(name: "A", lat: 1, lng: 2, appleId: "I1"))
  #expect(plan.evening.map(\.name) == ["A", "B"])
  #expect(plan.evening.map(\.source) == ["save", "suggested"])
  #expect(plan.evening.map(\.slot) == ["first", "second"])
  #expect(plan.evening[1].area == "Wynwood" && plan.evening[0].appleId == "I1")
  #expect(plan.matches(plan.evening))
  let suggestedFirst = SavedDatePlan(_id: "q", city: "Miami", date: "2026-12-19", stops: [.init(name: "S", lat: 1, lng: 2, area: nil)])
  #expect(suggestedFirst.firstSpot == nil)
}

@Test func anEveningReversesOnlyWhereTheOtherOrderStillMakesSense() throws {
  let evening = Evening(first: 0, second: 1)
  let drinks = try plan(kind: "classic", [stop("first", "Sanguich", category: "Restaurant"), stop("second", "Bar Nancy", category: "Nightlife")])
  let dessert = try plan(kind: "classic", [stop("first", "Sanguich", category: "Restaurant"), stop("second", "Azucar Ice Cream")])
  let walk = try plan(kind: "lowkey", [stop("first", "Panther", category: "Cafe"), stop("second", "Bayfront", category: "Park")])
  #expect(drinks.canReverse(evening))
  #expect(!dessert.canReverse(evening))
  #expect(walk.canReverse(evening))
  #expect(!drinks.canReverse(Evening(first: 0, second: 7)))
}

@Test func aLockedFirstStopKeepsItsPlaceWhenASavedPlanHoldsTheOtherOrder() throws {
  let date = try plan(kind: "lowkey", [stop("first", "Cafe A", lat: 1), stop("second", "Park B", lat: 2)])
  let saved = [SavedDatePlan(_id: "p", city: "Miami", date: "2026-12-19", stops: [
    .init(name: "Park B", lat: 2, lng: -80.2, area: nil), .init(name: "Cafe A", lat: 1, lng: -80.2, area: nil),
  ])]
  let stops = try #require(date.stops(Evening(first: 0, second: 1), reversed: false))
  #expect(saved.holdsOtherOrder(of: stops, firstLocked: false))
  #expect(!saved.holdsOtherOrder(of: stops, firstLocked: true))
}

@Test func aPlannerMatchesOnlyDatesInItsOwnListAndTakesTheirTime() throws {
  let date = try plan(kind: "lowkey", [stop("first", "Cafe A", lat: 1), stop("second", "Park B", lat: 2)])
  let stops = try #require(date.stops(Evening(first: 0, second: 1), reversed: false))
  let forward: [SavedDatePlan.Stop] = [.init(name: "Cafe A", lat: 1, lng: -80.2, area: nil), .init(name: "Park B", lat: 2, lng: -80.2, area: nil)]
  let personal = SavedDatePlan(_id: "p", city: "Miami", date: "2026-12-19", stops: forward, time: SavedDateTime(minute: 19 * 60))
  let shared = SavedDatePlan(_id: "l", city: "Miami", date: "2026-12-19", stops: Array(forward.reversed()), listId: "l1",
    time: SavedDateTime(minute: 21 * 60))
  let day = [personal, shared]
  #expect(day.inList(nil).map(\._id) == ["p"])
  #expect(day.inList("l1").map(\._id) == ["l"])
  #expect(day.counterpart(of: stops, inList: nil)?.time?.minute == 19 * 60)
  #expect(day.counterpart(of: stops, inList: "l1")?.time?.minute == 21 * 60)
  #expect(day.counterpart(of: stops, inList: "l2") == nil)
  #expect(!day.holdsOtherOrder(of: stops, firstLocked: false))
  #expect(day.inList("l1").holdsOtherOrder(of: stops, firstLocked: false))
  #expect(!day.inList(nil).holdsOtherOrder(of: stops, firstLocked: false))
}

@Test func aPlannerLeavesAnUntimedSavedDateWithoutATime() throws {
  let date = try plan(kind: "lowkey", [stop("first", "Cafe A", lat: 1), stop("second", "Park B", lat: 2)])
  let stops = try #require(date.stops(Evening(first: 0, second: 1), reversed: false))
  let forward: [SavedDatePlan.Stop] = [.init(name: "Cafe A", lat: 1, lng: -80.2, area: nil), .init(name: "Park B", lat: 2, lng: -80.2, area: nil)]
  let untimed = SavedDatePlan(_id: "u", city: "Miami", date: "2026-12-19", stops: Array(forward.reversed()))
  let timed = SavedDatePlan(_id: "t", city: "Miami", date: "2026-12-19", stops: forward, listId: "l1", time: SavedDateTime(minute: 20 * 60))
  let day = [untimed, timed]
  #expect(day.savedStart(of: stops, inList: nil) == .some(nil))
  #expect(day.savedStart(of: stops, inList: "l1") == .some(20 * 60))
  #expect(day.savedStart(of: stops, inList: "l2") == nil)
  #expect(([] as [SavedDatePlan]).savedStart(of: stops, inList: nil) == nil)
}

@Test func aSavedDateKeepsItsListAndTimeAndOlderRowsReadWithout() throws {
  let json = #"{"_id":"p","city":"Paris","date":"2027-03-28","stops":[],"listId":"l1","time":{"minute":1140,"timeZone":"Europe/Paris"}}"#
  let plan = try JSONDecoder().decode(SavedDatePlan.self, from: Data(json.utf8))
  #expect(plan.listId == "l1")
  #expect(plan.time == SavedDateTime(minute: 19 * 60, timeZone: "Europe/Paris"))
  let older = try JSONDecoder().decode(SavedDatePlan.self, from: Data(#"{"_id":"p","city":"Paris","date":"2027-03-28","stops":[]}"#.utf8))
  #expect(older.listId == nil && older.time == nil)
}

@Test func aListDateReopensWithoutThePaywallButItsCalendarStaysGated() throws {
  var saved = SavedDatePlan(_id: "p1", city: "Miami", date: "2026-12-19", stops: [])
  saved.listId = "l1"
  let link = AppLink.savedDate(saved)
  #expect(link == AppLink("/date-plan?city=Miami&date=2026-12-19&saved=p1&listId=l1"))
  #expect(PlanRoutes.allowedWithoutPersonalAccess(link))
  #expect(!PlanRoutes.allowedWithoutPersonalAccess(AppLink.calendar(try day("2026-12-19"), city: "Miami")))
  #expect(!PlanRoutes.allowedWithoutPersonalAccess(try #require(AppLink("/calendar?city=Miami&listId=l1"))))
}

@Test func aDateTimeStaysOnTheCityClockAcrossDaylightSaving() throws {
  let dinner = SavedDateTime(minute: 19 * 60, timeZone: "Europe/Paris")
  let iso = ISO8601DateFormatter()
  #expect(dinner.instant(on: try day("2027-03-27")) == iso.date(from: "2027-03-27T18:00:00Z"))
  #expect(dinner.instant(on: try day("2027-03-28")) == iso.date(from: "2027-03-28T17:00:00Z"))
  #expect(dinner.instant(on: try day("2027-10-31")) == iso.date(from: "2027-10-31T18:00:00Z"))
  let newYork = try #require(TimeZone(identifier: "America/New_York"))
  let berlin = try #require(TimeZone(identifier: "Europe/Berlin"))
  #expect(dinner.isElsewhere(than: newYork, on: try day("2027-03-28")))
  #expect(!dinner.isElsewhere(than: berlin, on: try day("2027-03-28")))
  #expect(SavedDateTime(minute: 19 * 60).instant(on: try day("2027-03-28")) == nil)
  #expect(!SavedDateTime(minute: 19 * 60).isElsewhere(than: newYork, on: try day("2027-03-28")))
}

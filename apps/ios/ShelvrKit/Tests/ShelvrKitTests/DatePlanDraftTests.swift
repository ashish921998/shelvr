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
  #expect(plan.look == nil)
  #expect(plan.evening.first?.artwork(dateKind: plan.kind) == "📍")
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

private func savedDate(kind: String? = "classic", reversed: Bool = false) throws -> SavedDatePlan {
  let stops = [#"{"name":"Lucy's","lat":25.77,"lng":-80.2,"itemId":"i1","slot":"first"}"#,
    #"{"name":"Private Client","lat":25.771,"lng":-80.2,"area":"Wynwood","slot":"second"}"#]
  let kind = kind.map { #","kind":"\#($0)""# } ?? ""
  let json = #"{"_id":"p","city":"Miami","date":"2026-12-26","time":{"minute":1140},"stops":[\#((reversed ? stops.reversed() : stops).joined(separator: ","))]\#(kind)}"#
  return try JSONDecoder().decode(SavedDatePlan.self, from: Data(json.utf8))
}

private func shown(_ date: CityDate, _ evening: Evening? = nil, reversed: Bool = false) throws -> [EveningStop] {
  let evening = try #require(evening ?? date.evenings.first)
  return try #require(date.stops(evening, reversed: reversed))
}

@Test func anEditOpensWithBothSavedStopsWhateverTheNewPlanSuggests() throws {
  let saved = try savedDate()
  let fetched = [
    try plan(kind: "classic", [stop("first", "Lucy's"), stop("second", "Chapman & Kirby", source: "suggested", lat: 25.772)]),
    try plan(kind: "classic", [stop("second", "Sunset Rooftop Lounge", source: "suggested", lat: 25.773), stop("first", "Lucy's"),
      stop("second", "Private Client", source: "suggested", lat: 25.771)]),
    try plan(kind: "classic", []),
  ]
  for date in fetched {
    let held = try #require(date.holding(saved))
    #expect(try shown(held).map(\.name) == ["Lucy's", "Private Client"])
    #expect([saved].plan(holding: try shown(held), at: 19 * 60)?.id == "p")
    #expect(held.kind == "classic")
    #expect(Set(held.stops.map(\.name)).count == held.stops.count)
  }
}

@Test func anEditedStopSwapsForTheNewSuggestionsAndComesBack() throws {
  let fetched = try plan(kind: "classic", [stop("first", "Lucy's"), stop("second", "Chapman & Kirby", source: "suggested", lat: 25.772),
    stop("first", "Mandolin", lat: 25.7705)])
  let saved = try savedDate()
  let held = try #require(fetched.holding(saved))
  let evening = try #require(held.evenings.first)
  let second = try #require(held.swap(evening, first: false, tried: []))
  #expect(try shown(held, second).map(\.name) == ["Lucy's", "Chapman & Kirby"])
  let tried = held.nextRound([], from: evening.second, to: second.second)
  #expect(held.swap(second, first: false, tried: tried) == evening)
  #expect(try shown(held, held.swap(evening, first: true, tried: [])).map(\.name) == ["Mandolin", "Private Client"])
}

@Test func anEditKeepsASavedOrderThatStartsWithTheSecondStop() throws {
  let saved = try savedDate(reversed: true)
  let fetched = try plan(kind: "classic", [stop("first", "Lucy's"), stop("second", "Elsewhere", lat: 25.772)])
  let held = try #require(fetched.holding(saved))
  #expect(saved.startsWithSecond)
  #expect(try shown(held, reversed: saved.startsWithSecond).map(\.name) == ["Private Client", "Lucy's"])
  #expect(saved.firstSpot == nil)
  #expect(try !savedDate().startsWithSecond)
}

@Test func anEditKeepsItsKindAndTakesNoStopsFromAnother() throws {
  let coffee = try plan(kind: "lowkey", [stop("first", "Panther", lat: 25.7705), stop("second", "Bayfront", lat: 25.772)])
  let saved = try savedDate()
  let held = try #require(coffee.holding(saved))
  #expect(held.kind == "classic")
  #expect(held.stops.map(\.name) == ["Lucy's", "Private Client"])
  #expect(try coffee.holding(try savedDate(kind: nil))?.kind == "lowkey")
}

@Test func anEditedSharedListPlaceKeepsItsListSourceSoItsPartnerCanSwap() throws {
  let json = #"{"_id":"p","city":"Miami","date":"2026-12-26","listId":"l","kind":"classic","stops":[{"name":"Lucy's","lat":25.77,"lng":-80.2},{"name":"Private Client","lat":25.771,"lng":-80.2}]}"#
  let saved = try JSONDecoder().decode(SavedDatePlan.self, from: Data(json.utf8))
  let fetched = try plan(kind: "classic", [stop("second", "Chapman & Kirby", source: "suggested", lat: 25.772), stop("first", "Lucy's", source: "list")])
  let held = try #require(fetched.holding(saved))
  let evening = try #require(held.evenings.first)
  let next = try #require(held.swap(evening, first: false, tried: []))
  #expect(try shown(held, next).map(\.source) == ["list", "suggested"])
}

@Test func onlyATwoStopDateIsHeld() throws {
  let one = SavedDatePlan(_id: "q", city: "Miami", date: "2026-12-26", stops: [.init(name: "S", lat: 1, lng: 2, area: nil)])
  #expect(try plan(kind: "classic", []).holding(one) == nil)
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

@Test func calendarKeepsSharedCoffeeDateContextAndReversedArtwork() throws {
  let json = """
    {"_id":"p","city":"Miami","date":"2026-12-19","listId":"list","kind":"lowkey","stops":[
      {"name":"Bayfront","lat":1,"lng":2,"category":"Park","slot":"second"},
      {"name":"Panther","lat":3,"lng":4,"slot":"first"}]}
    """
  let saved = try JSONDecoder().decode(SavedDatePlan.self, from: Data(json.utf8))
  let link = AppLink.savedDate(saved)
  #expect(PlanRoutes.listID(link) == "list")
  #expect(PlanRoutes.allowedWithoutPersonalAccess(link))
  #expect(PlanRoutes.savedDateID(link) == "p")
  #expect(saved.look == DateLook(titleKey: "datePlan.titleWalk", cover: "plan-coffee"))
  let kind = try #require(saved.kind)
  #expect(saved.evening.map { $0.placeKind(dateKind: kind) } == [.activities, .coffee])
  #expect(saved.evening.first?.artwork(dateKind: kind) == "🌳")
  let fields = try #require(saved.evening.first?.savedFields)
  #expect(fields["slot"] as? String == "second")
  #expect(fields["category"] as? String == "Park")
}

@Test func distinctVenuesAtOneAddressDoNotDiscardAnEdit() throws {
  let json = #"{"_id":"p","city":"Miami","date":"2026-12-19","stops":[{"name":"Cafe","lat":1,"lng":2,"appleId":"A"}]}"#
  let plan = try JSONDecoder().decode(SavedDatePlan.self, from: Data(json.utf8))
  let other = EveningStop(slot: "first", source: "save", itemId: nil, name: "Cafe", lat: 1, lng: 2, appleId: "B", area: nil, why: nil)
  #expect(!plan.matches([other]))
  #expect(!plan.hasSamePlaces([other]))
}

@Test func aSavedDateKeepsItsTimeAndOlderRowsReadWithout() throws {
  let json = #"{"_id":"p","city":"Paris","date":"2027-03-28","stops":[],"time":{"minute":1140,"timeZone":"Europe/Paris"}}"#
  let plan = try JSONDecoder().decode(SavedDatePlan.self, from: Data(json.utf8))
  #expect(plan.time == SavedDateTime(minute: 19 * 60, timeZone: "Europe/Paris"))
  let older = try JSONDecoder().decode(SavedDatePlan.self, from: Data(#"{"_id":"p","city":"Paris","date":"2027-03-28","stops":[]}"#.utf8))
  #expect(older.time == nil)
  #expect(SavedDateTime(minute: 19 * 60, timeZone: "Europe/Paris").arguments.count == 2)
  #expect(SavedDateTime(minute: 19 * 60).arguments.count == 1)
}

@Test func aNewSaveReplacesOnlyTheSamePlacesAtTheSameTimeOrWithoutOne() throws {
  func saved(_ id: String, _ names: [String], minute: Int?) throws -> SavedDatePlan {
    let stops = names.map { name in #"{"name":"\#(name)","lat":\#(name == "A" ? 1 : 2),"lng":-80.2}"# }
    let time = minute.map { #","time":{"minute":\#($0)}"# } ?? ""
    let json = #"{"_id":"\#(id)","city":"Miami","date":"2026-12-19","stops":[\#(stops.joined(separator: ","))]\#(time)}"#
    return try JSONDecoder().decode(SavedDatePlan.self, from: Data(json.utf8))
  }
  let date = try plan(kind: "classic", [stop("first", "A", lat: 1), stop("second", "B", lat: 2)])
  let stops = try #require(date.stops(Evening(first: 0, second: 1), reversed: false))
  let seven = try saved("seven", ["A", "B"], minute: 19 * 60)
  let nineReversed = try saved("nine", ["B", "A"], minute: 21 * 60)
  let older = try saved("older", ["B", "A"], minute: nil)
  let plans = [seven, nineReversed, older]
  #expect(plans.plan(holding: stops, at: 19 * 60)?.id == "seven")
  #expect(plans.plan(holding: stops, at: 21 * 60) == nil)
  #expect(plans.planToReplace(with: stops, at: 21 * 60)?.id == "nine")
  #expect(plans.planToReplace(with: stops, at: nil)?.id == "older")
  #expect(plans.planToReplace(with: stops, at: 20 * 60)?.id == "older")
  #expect([seven, nineReversed].planToReplace(with: stops, at: 20 * 60) == nil)
  #expect([seven].planToReplace(with: stops, at: 21 * 60) == nil)
}

@Test func aDateTimeStaysOnTheCityClockAcrossDaylightSaving() throws {
  let dinner = SavedDateTime(minute: 19 * 60, timeZone: "Europe/Paris")
  let iso = ISO8601DateFormatter()
  #expect(dinner.instant(on: try day("2027-03-27")) == iso.date(from: "2027-03-27T18:00:00Z"))
  #expect(dinner.instant(on: try day("2027-03-28")) == iso.date(from: "2027-03-28T17:00:00Z"))
  #expect(dinner.instant(on: try day("2027-10-31")) == iso.date(from: "2027-10-31T18:00:00Z"))
  #expect(SavedDateTime(minute: 19 * 60).instant(on: try day("2027-03-28")) == nil)
}

import Foundation
import Testing
@testable import ShelvrKit

private let utc = TimeZone(identifier: "UTC") ?? .gmt

private func date(kind: String = "classic", status: String = "ready", _ stops: [String], evenings: String = #"[{"first":0,"second":1}]"#) throws -> CityDate {
  let json = #"{"status":"\#(status)","city":"Lisbon","kind":"\#(kind)","stops":[\#(stops.joined(separator: ","))],"evenings":\#(evenings)}"#
  return try JSONDecoder().decode(CityDate.self, from: Data(json.utf8))
}

private func stop(_ slot: String, _ name: String, lat: Double, source: String = "catalog", category: String = "Restaurant", keepsOrder: Bool = false) -> String {
  #"{"slot":"\#(slot)","source":"\#(source)","name":"\#(name)","lat":\#(lat),"lng":-9.14,"category":"\#(category)"\#(keepsOrder ? #","keepsOrder":true"# : "")}"#
}

private let tasca = stop("first", "Tasca", lat: 38.711)
private let copo = stop("second", "Copo", lat: 38.713, category: "Nightlife")
private let adega = stop("second", "Adega", lat: 38.715, category: "Nightlife")
private let pair = Evening(first: 0, second: 1)

@Test func twoReviewedPlacesMakeADateAndCanBeSwapped() throws {
  let plan = try date([tasca, copo, adega])
  #expect(plan.swap(pair, first: false, tried: []) == Evening(first: 0, second: 2))
  #expect(plan.swap(pair, first: true, tried: []) == nil)
}

@Test func aDateSavedWithoutSavesReopensAndStillSwaps() throws {
  let plan = try date([tasca, copo, adega])
  let saved = SavedDatePlan(_id: "p", city: "Lisbon", date: "2027-01-11", stops: [
    .init(name: "Tasca", lat: 38.711, lng: -9.14, area: nil), .init(name: "Copo", lat: 38.713, lng: -9.14, area: nil),
  ], kind: "classic")
  #expect(saved.firstSpot == nil)
  let held = try #require(plan.holding(saved))
  let evening = try #require(held.evenings.first)
  #expect(held.stops(evening, reversed: false)?.map(\.name) == ["Tasca", "Copo"])
  let next = try #require(held.swap(evening, first: false, tried: []))
  #expect(held.stops[next.second].name == "Adega")

  let gone = try #require(try date([adega], evenings: "[]").holding(saved))
  let kept = try #require(gone.evenings.first)
  #expect(gone.stops(kept, reversed: false)?.map(\.name) == ["Tasca", "Copo"])
  #expect(gone.swap(kept, first: false, tried: []).map { gone.stops[$0.second].name } == "Adega")
}

@Test func aPlaceClosedInTheOtherOrderCannotBeReversed() throws {
  #expect(try date([tasca, copo]).canReverse(pair))
  let fixed = try date([stop("first", "Tasca", lat: 38.711, keepsOrder: true), copo])
  #expect(!fixed.canReverse(pair))
  #expect(fixed.keepsOrder(pair))
}

@Test func plansForTheChosenTimeOrTheTimeEachKindWouldStart() throws {
  let day = try #require(PlanDay("2027-01-11"))
  let now = try #require(ISO8601DateFormatter().date(from: "2027-01-10T12:00:00Z"))
  let usual = try #require(DateWhen(day: day, chosen: nil, timeEdited: false, now: now, timeZone: utc))
  #expect(usual.date == "2027-01-11" && usual.classic == 19 * 60 && usual.lowkey == 10 * 60)
  let chosen = try #require(DateWhen(day: day, chosen: 750, timeEdited: true, now: now, timeZone: utc))
  #expect(chosen.classic == 750 && chosen.lowkey == 750)
  #expect(DateWhen(day: day, chosen: nil, timeEdited: true, now: now, timeZone: utc) == nil)
}

@Test func aPlanSaysWhetherItDependsOnTheTimeAndAnEditKeepsThat() throws {
  func decoded(_ extra: String) throws -> CityDate {
    let json = #"{"status":"no_pair","city":"Lisbon","kind":"classic","stops":[\#(copo)],"evenings":[]\#(extra)}"#
    return try JSONDecoder().decode(CityDate.self, from: Data(json.utf8))
  }
  let timed = try decoded(#","dependsOnTime":true"#)
  #expect(timed.dependsOnTime == true)
  #expect(try decoded("").dependsOnTime == nil)
  let saved = SavedDatePlan(_id: "p", city: "Lisbon", date: "2027-01-11", stops: [
    .init(name: "Tasca", lat: 38.711, lng: -9.14, area: nil), .init(name: "Copo", lat: 38.713, lng: -9.14, area: nil),
  ], kind: "classic")
  #expect(timed.holding(saved)?.dependsOnTime == true)
}

@Test func planningAgainKeepsTheShownPlacesThatAreStillOffered() throws {
  let shown = try #require(try date([tasca, adega]).stops(pair, reversed: true))
  let both = try date([tasca, copo, adega])
  #expect(both.evening(keeping: shown) == Evening(first: 0, second: 2))
  let one = try date([stop("first", "Grelha", lat: 38.712), tasca, copo], evenings: #"[{"first":0,"second":2},{"first":1,"second":2}]"#)
  #expect(one.evening(keeping: shown) == Evening(first: 1, second: 2))
  let none = try date([stop("first", "Grelha", lat: 38.712), copo])
  #expect(none.evening(keeping: shown) == nil)
}

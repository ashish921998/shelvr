import Foundation
import Testing
@testable import ShelvrKit

@Test func pagedTripsKeepTheFirstAppearanceAcrossUpdates() throws {
  let json = """
    {"isDone":false,"continueCursor":"c","page":[
    {"_id":"a","city":"A","dayCount":2,"stopCount":1},
    {"_id":"b","city":"B","dayCount":4,"stopCount":8},
    {"_id":"b","city":"B","dayCount":4,"stopCount":8}]}
    """
  let page = try JSONDecoder().decode(TripsPage.self, from: Data(json.utf8))
  #expect(page.newTrips(after: ["a"]).map(\.id) == ["b"])
}

@Test func theNextTripLeadsTheListAndTheRestKeepTheirOrder() throws {
  let json = """
    {"isDone":true,"continueCursor":"c","page":[
    {"_id":"undated","city":"A","dayCount":2,"stopCount":1},
    {"_id":"later","city":"B","startDate":"2027-02-01","dayCount":3,"stopCount":4},
    {"_id":"past","city":"C","startDate":"2026-11-01","dayCount":2,"stopCount":2},
    {"_id":"ongoing","city":"D","startDate":"2026-12-17","dayCount":3,"stopCount":5},
    {"_id":"soon","city":"E","startDate":"2026-12-22","dayCount":2,"stopCount":6}]}
    """
  let trips = try JSONDecoder().decode(TripsPage.self, from: Data(json.utf8)).page
  let today = try #require(PlanDay("2026-12-18"))
  #expect(trips.nextTripFirst(today: today).map(\.id) == ["ongoing", "undated", "later", "past", "soon"])
  let afterwards = try #require(PlanDay("2026-12-20"))
  #expect(trips.nextTripFirst(today: afterwards).map(\.id) == ["soon", "undated", "later", "past", "ongoing"])
  let pastOnly = Array(trips.filter { $0.id == "past" || $0.id == "undated" })
  #expect(pastOnly.nextTripFirst(today: today).map(\.id) == ["undated", "past"])
}
